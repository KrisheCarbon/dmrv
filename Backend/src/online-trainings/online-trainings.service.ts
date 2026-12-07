import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canManageOnlineTrainings,
  contactEmail,
  formatRoleLabel,
  isOnlineTrainingLanguage,
  moduleStatusLabel,
  normalizeVideoUrl,
  onlineTrainingLanguageLabel,
  progressPercent,
  summarizeVideos,
  videoStatusLabel,
  type OnlineTrainingMark,
  type OnlineTrainingModule,
  type OnlineTrainingModuleProgress,
  type OnlineTrainingPersonDetail,
  type OnlineTrainingPersonProgress,
  type OnlineTrainingStats,
  type OnlineTrainingVideo,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

export interface OnlineTrainingVideoInput {
  id?: string;
  heading?: string;
  url?: string;
}

export interface SaveOnlineTrainingPayload {
  language?: string;
  name?: string;
  videos?: OnlineTrainingVideoInput[];
}

interface ModuleRow {
  id: string;
  language: string;
  name: string;
  updated_at: string;
}

interface VideoRow {
  id: string;
  module_id: string;
  heading: string;
  url: string;
  position: number;
}

interface ProgressRow {
  user_id: string;
  video_id: string;
  seen_at: string | null;
  completed_at: string | null;
}

interface UserRow {
  id: string;
  full_name: string | null;
  role: string;
  email: string | null;
  phone: string | null;
}

interface NormalizedVideo {
  id?: string;
  heading: string;
  url: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VIDEO_LIMIT = 30;

@Injectable()
export class OnlineTrainingsService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async list(user: AuthenticatedUser): Promise<OnlineTrainingModule[]> {
    const [modules, videos, progress] = await Promise.all([
      this.moduleRows(),
      this.videoRows(),
      this.progressRows(user.id),
    ]);
    return this.assemble(modules, videos, progress);
  }

  async findOne(user: AuthenticatedUser, id: string): Promise<OnlineTrainingModule> {
    this.assertUuid(id, 'That module was not found.');
    const module = await this.moduleById(id);
    const [videos, progress] = await Promise.all([
      this.videoRows(id),
      this.progressRows(user.id),
    ]);
    const [assembled] = this.assemble([module], videos, progress);
    return assembled;
  }

  async create(
    user: AuthenticatedUser,
    payload: SaveOnlineTrainingPayload,
  ): Promise<OnlineTrainingModule> {
    this.assertCanManage(user);
    const language = this.normalizeLanguage(payload.language);
    const name = this.normalizeName(payload.name);
    const videos = this.normalizeVideos(payload.videos ?? []);

    const { data, error } = await this.db
      .from('online_training_modules')
      .insert({
        language,
        name,
        created_by: user.id,
      })
      .select('id')
      .single();
    if (error) this.throwDb(error.message);

    try {
      await this.replaceVideos(data.id as string, videos, []);
    } catch (error) {
      await this.db.from('online_training_modules').delete().eq('id', data.id);
      throw error;
    }
    return this.findOne(user, data.id as string);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: SaveOnlineTrainingPayload,
  ): Promise<OnlineTrainingModule> {
    this.assertCanManage(user);
    this.assertUuid(id, 'That module was not found.');
    await this.moduleById(id);
    const language = this.normalizeLanguage(payload.language);
    const name = this.normalizeName(payload.name);
    const videos = payload.videos === undefined ? null : this.normalizeVideos(payload.videos);

    const { error } = await this.db
      .from('online_training_modules')
      .update({
        language,
        name,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (error) this.throwDb(error.message);

    if (videos) {
      const existing = await this.videoRows(id);
      await this.replaceVideos(id, videos, existing);
    }
    return this.findOne(user, id);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanManage(user);
    this.assertUuid(id, 'That module was not found.');
    await this.moduleById(id);
    const { error } = await this.db.from('online_training_modules').delete().eq('id', id);
    if (error) this.throwDb(error.message);
  }

  async markSeen(user: AuthenticatedUser, videoId: string): Promise<OnlineTrainingMark> {
    return this.mark(user, videoId, 'seen');
  }

  async markComplete(user: AuthenticatedUser, videoId: string): Promise<OnlineTrainingMark> {
    return this.mark(user, videoId, 'complete');
  }

  async markIncomplete(user: AuthenticatedUser, videoId: string): Promise<OnlineTrainingMark> {
    return this.mark(user, videoId, 'uncomplete');
  }

  async stats(user: AuthenticatedUser): Promise<OnlineTrainingStats> {
    this.assertCanManage(user);
    const [modules, videos, progress, people] = await Promise.all([
      this.moduleRows(),
      this.videoRows(),
      this.progressRows(),
      this.peopleRows(),
    ]);
    const publishedVideos = videos.length;
    const rows = people.map((person) =>
      this.personProgress(person, modules, videos, progress),
    );
    rows.sort((a, b) => a.full_name.localeCompare(b.full_name));
    return {
      modules_total: modules.length,
      videos_total: publishedVideos,
      people: rows,
    };
  }

  async statsFor(user: AuthenticatedUser, userId: string): Promise<OnlineTrainingPersonDetail> {
    this.assertCanManage(user);
    this.assertUuid(userId, 'That person was not found.');
    const person = await this.personById(userId);
    const [modules, videos, progress] = await Promise.all([
      this.moduleRows(),
      this.videoRows(),
      this.progressRows(userId),
    ]);
    const summary = this.personProgress(person, modules, videos, progress);
    const marks = new Map(progress.map((row) => [row.video_id, row]));
    const detailModules: OnlineTrainingModuleProgress[] = modules
      .map((module) => {
        const moduleVideos = videos
          .filter((video) => video.module_id === module.id)
          .sort((a, b) => a.position - b.position);
        const videoProgress = moduleVideos.map((video) => {
          const mark = marks.get(video.id);
          const completed = Boolean(mark?.completed_at);
          const seen = completed || Boolean(mark?.seen_at);
          return {
            id: video.id,
            heading: video.heading,
            seen,
            completed,
            status_label: videoStatusLabel(seen, completed),
          };
        });
        const counts = summarizeVideos(
          videoProgress.map((video) => ({
            seen_at: video.seen ? video.id : null,
            completed_at: video.completed ? video.id : null,
          })),
        );
        return {
          id: module.id,
          language: module.language,
          language_label: onlineTrainingLanguageLabel(module.language),
          name: module.name,
          videos_seen: counts.videos_seen,
          videos_completed: counts.videos_completed,
          videos_total: counts.videos_total,
          status_label: moduleStatusLabel(
            counts.videos_completed,
            counts.videos_seen,
            counts.videos_total,
          ),
          videos: videoProgress,
        };
      })
      .sort(
        (a, b) =>
          a.language_label.localeCompare(b.language_label) || a.name.localeCompare(b.name),
      );

    return {
      ...summary,
      modules: detailModules,
    };
  }

  private personProgress(
    person: UserRow,
    modules: ModuleRow[],
    videos: VideoRow[],
    progress: ProgressRow[],
  ): OnlineTrainingPersonProgress {
    const marks = progress.filter((row) => row.user_id === person.id);
    const byVideo = new Map(marks.map((row) => [row.video_id, row]));
    let videosSeen = 0;
    let videosCompleted = 0;
    let modulesCompleted = 0;
    let modulesWithVideos = 0;

    for (const module of modules) {
      const moduleVideos = videos.filter((video) => video.module_id === module.id);
      if (moduleVideos.length === 0) continue;
      modulesWithVideos += 1;
      let completed = 0;
      for (const video of moduleVideos) {
        const mark = byVideo.get(video.id);
        if (mark?.completed_at) {
          completed += 1;
          videosCompleted += 1;
          videosSeen += 1;
        } else if (mark?.seen_at) {
          videosSeen += 1;
        }
      }
      if (completed === moduleVideos.length) modulesCompleted += 1;
    }

    return {
      id: person.id,
      full_name: this.personName(person),
      role: person.role,
      role_label: formatRoleLabel(person.role),
      email: contactEmail(person.email),
      videos_seen: videosSeen,
      videos_completed: videosCompleted,
      videos_total: videos.length,
      modules_completed: modulesCompleted,
      modules_total: modulesWithVideos,
      progress_percent: progressPercent(videosCompleted, videos.length),
    };
  }

  private async mark(
    user: AuthenticatedUser,
    videoId: string,
    mode: 'seen' | 'complete' | 'uncomplete',
  ): Promise<OnlineTrainingMark> {
    this.assertUuid(videoId, 'That video was not found.');
    await this.videoById(videoId);
    const existing = await this.progressFor(user.id, videoId);
    const now = new Date().toISOString();

    if (!existing) {
      if (mode === 'uncomplete') {
        return { video_id: videoId, seen_at: null, completed_at: null };
      }
      const row = {
        user_id: user.id,
        video_id: videoId,
        seen_at: now,
        completed_at: mode === 'complete' ? now : null,
      };
      const { error } = await this.db.from('online_training_progress').insert(row);
      if (error) this.throwDb(error.message);
      return { video_id: videoId, seen_at: row.seen_at, completed_at: row.completed_at };
    }

    const patch: { seen_at?: string; completed_at?: string | null } = {};
    if (mode === 'uncomplete') {
      if (existing.completed_at) patch.completed_at = null;
    } else {
      if (!existing.seen_at) patch.seen_at = now;
      if (mode === 'complete' && !existing.completed_at) patch.completed_at = now;
    }

    if (Object.keys(patch).length > 0) {
      const { error } = await this.db
        .from('online_training_progress')
        .update(patch)
        .eq('user_id', user.id)
        .eq('video_id', videoId);
      if (error) this.throwDb(error.message);
    }

    return {
      video_id: videoId,
      seen_at: patch.seen_at ?? existing.seen_at,
      completed_at:
        patch.completed_at !== undefined ? patch.completed_at : existing.completed_at,
    };
  }

  private assemble(
    modules: ModuleRow[],
    videos: VideoRow[],
    progress: ProgressRow[],
  ): OnlineTrainingModule[] {
    const marks = new Map(progress.map((row) => [row.video_id, row]));
    return modules
      .map((module) => {
        const moduleVideos: OnlineTrainingVideo[] = videos
          .filter((video) => video.module_id === module.id)
          .sort((a, b) => a.position - b.position)
          .map((video) => {
            const mark = marks.get(video.id);
            return {
              id: video.id,
              heading: video.heading,
              url: video.url,
              position: video.position,
              seen_at: mark?.seen_at ?? null,
              completed_at: mark?.completed_at ?? null,
            };
          });
        return {
          id: module.id,
          language: module.language,
          language_label: onlineTrainingLanguageLabel(module.language),
          name: module.name,
          updated_at: module.updated_at,
          ...summarizeVideos(moduleVideos),
          videos: moduleVideos,
        };
      })
      .sort(
        (a, b) =>
          a.language_label.localeCompare(b.language_label) || a.name.localeCompare(b.name),
      );
  }

  private async replaceVideos(
    moduleId: string,
    videos: NormalizedVideo[],
    existing: VideoRow[],
  ): Promise<void> {
    const existingIds = new Set(existing.map((video) => video.id));
    const kept = new Set<string>();
    for (const video of videos) {
      if (!video.id) continue;
      if (!existingIds.has(video.id)) {
        throw new BadRequestException('One of these videos is not in this module.');
      }
      kept.add(video.id);
    }

    const remove = existing.filter((video) => !kept.has(video.id)).map((video) => video.id);
    if (remove.length > 0) {
      const { error } = await this.db.from('online_training_videos').delete().in('id', remove);
      if (error) this.throwDb(error.message);
    }

    const now = new Date().toISOString();
    for (let index = 0; index < videos.length; index += 1) {
      const video = videos[index];
      if (video.id) {
        const { error } = await this.db
          .from('online_training_videos')
          .update({
            heading: video.heading,
            url: video.url,
            position: index,
            updated_at: now,
          })
          .eq('id', video.id);
        if (error) this.throwDb(error.message);
      } else {
        const { error } = await this.db.from('online_training_videos').insert({
          module_id: moduleId,
          heading: video.heading,
          url: video.url,
          position: index,
        });
        if (error) this.throwDb(error.message);
      }
    }

    if (videos.length > 0 || remove.length > 0) {
      const { error } = await this.db
        .from('online_training_modules')
        .update({ updated_at: now })
        .eq('id', moduleId);
      if (error) this.throwDb(error.message);
    }
  }

  private async moduleRows(): Promise<ModuleRow[]> {
    const { data, error } = await this.db
      .from('online_training_modules')
      .select('id, language, name, updated_at')
      .order('name', { ascending: true })
      .limit(500);
    if (error) this.throwDb(error.message);
    return (data ?? []) as ModuleRow[];
  }

  private async moduleById(id: string): Promise<ModuleRow> {
    const { data, error } = await this.db
      .from('online_training_modules')
      .select('id, language, name, updated_at')
      .eq('id', id)
      .maybeSingle();
    if (error) this.throwDb(error.message);
    if (!data) throw new NotFoundException('That module was not found.');
    return data as ModuleRow;
  }

  private async videoRows(moduleId?: string): Promise<VideoRow[]> {
    let query = this.db
      .from('online_training_videos')
      .select('id, module_id, heading, url, position')
      .order('position', { ascending: true })
      .limit(5000);
    if (moduleId) query = query.eq('module_id', moduleId);
    const { data, error } = await query;
    if (error) this.throwDb(error.message);
    return (data ?? []) as VideoRow[];
  }

  private async videoById(id: string): Promise<void> {
    const { data, error } = await this.db
      .from('online_training_videos')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (error) this.throwDb(error.message);
    if (!data) throw new NotFoundException('That video was not found.');
  }

  private async progressRows(userId?: string): Promise<ProgressRow[]> {
    let query = this.db
      .from('online_training_progress')
      .select('user_id, video_id, seen_at, completed_at')
      .limit(20000);
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query;
    if (error) this.throwDb(error.message);
    return (data ?? []) as ProgressRow[];
  }

  private async progressFor(userId: string, videoId: string): Promise<ProgressRow | null> {
    const { data, error } = await this.db
      .from('online_training_progress')
      .select('user_id, video_id, seen_at, completed_at')
      .eq('user_id', userId)
      .eq('video_id', videoId)
      .maybeSingle();
    if (error) this.throwDb(error.message);
    return (data as ProgressRow | null) ?? null;
  }

  private async peopleRows(): Promise<UserRow[]> {
    const { data, error } = await this.db
      .from('users')
      .select('id, full_name, role, email, phone, status')
      .in('status', ['active', 'pending_auth'])
      .order('full_name', { ascending: true })
      .limit(2000);
    if (error) this.throwDb(error.message);
    return (data ?? []) as UserRow[];
  }

  private async personById(id: string): Promise<UserRow> {
    const { data, error } = await this.db
      .from('users')
      .select('id, full_name, role, email, phone')
      .eq('id', id)
      .maybeSingle();
    if (error) this.throwDb(error.message);
    if (!data) throw new NotFoundException('That person was not found.');
    return data as UserRow;
  }

  private personName(person: UserRow): string {
    const name = person.full_name?.trim();
    if (name) return name;
    return contactEmail(person.email) || person.phone || 'Unnamed';
  }

  private normalizeLanguage(language: unknown): string {
    const value = typeof language === 'string' ? language : '';
    if (!isOnlineTrainingLanguage(value)) {
      throw new BadRequestException('Choose a language.');
    }
    return value;
  }

  private normalizeName(name: unknown): string {
    const value = typeof name === 'string' ? name.trim() : '';
    if (!value) throw new BadRequestException('Add a module name.');
    if (value.length > 120) {
      throw new BadRequestException('Keep the module name under 120 characters.');
    }
    return value;
  }

  private normalizeVideos(videos: OnlineTrainingVideoInput[]): NormalizedVideo[] {
    if (!Array.isArray(videos)) {
      throw new BadRequestException('Add videos as a list.');
    }
    if (videos.length > VIDEO_LIMIT) {
      throw new BadRequestException(`A module can hold up to ${VIDEO_LIMIT} videos.`);
    }
    return videos.map((video, index) => {
      const place = index + 1;
      const heading = typeof video?.heading === 'string' ? video.heading.trim() : '';
      const url = normalizeVideoUrl(typeof video?.url === 'string' ? video.url : '');
      if (!heading) throw new BadRequestException(`Add a heading for video ${place}.`);
      if (heading.length > 160) {
        throw new BadRequestException(`Keep the heading for video ${place} under 160 characters.`);
      }
      if (!url) {
        throw new BadRequestException(`Add a full http or https link for video ${place}.`);
      }
      const id = typeof video?.id === 'string' && video.id ? video.id : undefined;
      if (id && !UUID_RE.test(id)) {
        throw new BadRequestException('One of these videos is not valid.');
      }
      return { id, heading, url };
    });
  }

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canManageOnlineTrainings(user.role)) {
      throw new ForbiddenException('Only admins and managers can manage online trainings.');
    }
  }

  private assertUuid(id: string, message: string): void {
    if (!UUID_RE.test(id)) throw new NotFoundException(message);
  }

  private throwDb(message: string): never {
    if (/online_training_/i.test(message) && /does not exist|schema cache/i.test(message)) {
      throw new BadRequestException(
        'Online trainings are not set up on this database yet. Apply migration 101_online_trainings.sql.',
      );
    }
    throw new BadRequestException(message);
  }
}
