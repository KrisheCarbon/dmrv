# 2. Who can see which farmers

The phone shows the farmers the API returns. It does not apply a second filter. After sync, `GET /farms` (no `page`) is stored in the local `farmers` table, and the list is that table.

There is no separate phone role called operator. The people who open Farmers Network are admin, manager, supervisor, and climapreneur. A user can also be linked as a kontikki operator in `kontikki_operators`. That link is used when a climapreneur picks a supervisor for a soil sample. It does not decide which farmers they see.

## The rule

| Who is signed in | Farmers `GET /farms` returns | Where they may create a farmer |
| --- | --- | --- |
| Admin or manager | Every farmer | Any cluster |
| Supervisor | Every farmer | Only a cluster listed for them in `cluster_supervisors` |
| Climapreneur | Farmers they created, farmers assigned to them, and every farmer whose `cluster_id` is one of their rows in `cluster_climapreneurs` | Only a cluster listed for them in `cluster_climapreneurs` |

A climapreneur and a supervisor do not see the same list.

- A climapreneur sees farmers in **their** clusters. That includes a farmer a supervisor saved, when that farmer's cluster is one of the climapreneur's clusters. They do not see a farmer a supervisor saved in some other cluster.
- A supervisor **sees every farmer in the company**, including farmers entered by other supervisors and by climapreneurs outside the supervisor's own clusters. Creating a farmer is still limited to the supervisor's clusters. Reading is not.

Plots, consent, and soil samples follow the farmer. If the climapreneur cannot open the farmer, they cannot open that farmer's plots, consent, or samples.

## A short example

Clusters: Kondapur and Gollapalli.

- Supervisor S is assigned to Kondapur.
- Climapreneur C is assigned to Kondapur.
- Climapreneur D is assigned to Gollapalli.

S saves farmer Rani in Kondapur. C sees Rani, because Kondapur is C's cluster. D does not see Rani.

D saves farmer Lakshmi in Gollapalli. C does not see Lakshmi. S does see Lakshmi, because a supervisor's read is the full list, not "my clusters only".

C also sees a farmer C saved themselves, even if that row has no cluster. A farmer with no cluster is visible to its creator and to the person in `assigned_to`. It is not visible to other climapreneurs.

Creating a farmer sets both `created_by` and `assigned_to` to the person who saved it. That does not hide the farmer from the rest of the cluster.

## What else is limited the same way

| Record | Climapreneur | Supervisor |
| --- | --- | --- |
| Farm plots | Plots of the farmers above | Every plot |
| Consent | Consent of the farmers above | Every consent |
| Soil samples | Samples they created, samples submitted to them, and samples on farmers they can see | Every sample. The phone inbox is that full download, filtered on the device by status |
| Soil reports | No card, and the report API refuses them | Can attach a report |
| Farmer stats card | Hidden | Shown. Scope defaults to their team |

The phone downloads samples with `GET /soil-tests` and does not pass `inbox=1`. For a supervisor that response is every sample, because a supervisor can see every farmer. The inbox screen then filters those rows by status (waiting for pickup, ready to test, tested).

The API also has `GET /soil-tests?inbox=1`, which keeps only samples whose `submitted_to_supervisor_id` is that supervisor. The phone does not call it. A climapreneur's new sample is saved as `collected` with no supervisor id, so that inbox filter would hide it until a supervisor accepts it and their id is written.

`kontikki_operators` is not used for the farmer list. The soil API finds a climapreneur's supervisors from the zone of their cluster, and still counts a leftover kiln link. The phone does not call the options endpoint.

## Where this is written

The filter is one function. Admin, manager, supervisor, and dMRV viewer skip it. On the phone the dMRV viewer never gets this far.

```45:50:Tech/Backend/src/farms/farm-visibility.ts
export function farmVisibilityFilter(userId: string, clusterIds: string[]): string {
  const parts = [`created_by.eq.${userId}`, `assigned_to.eq.${userId}`];
  if (clusterIds.length > 0) {
    parts.push(`cluster_id.in.(${clusterIds.join(',')})`);
  }
  return parts.join(',');
}
```

Cluster ids come from `cluster_supervisors` or `cluster_climapreneurs`:

```16:29:Tech/Backend/src/farms/farm-visibility.ts
export async function assignedFieldClusterIds(
  db: DatabaseClient,
  user: AuthenticatedUser,
): Promise<string[]> {
  const isSupervisor = user.role === 'supervisor';
  const isClimapreneur = user.role === 'climapreneur';
  if (!isSupervisor && !isClimapreneur) return [];

  const table = isSupervisor ? 'cluster_supervisors' : 'cluster_climapreneurs';
  const column = isSupervisor ? 'supervisor_id' : 'climapreneur_id';
```

`GET /farms` uses it in `FarmsService.findAll`. Portal roles, including supervisor, set `seeAll` and do not apply the filter:

```126:143:Tech/Backend/src/farms/farms.service.ts
const seeAll = seesEveryFarm(user.role);
const visibility = seeAll
  ? ''
  : farmVisibilityFilter(
      user.id,
      await assignedFieldClusterIds(this.db, user),
    );
// if (!seeAll) query = query.or(visibility)
```

`seesEveryFarm` is `canAccessWebPortal`: admin, manager, supervisor, and dMRV viewer.

Plots, consent, and samples call `visibleFarmIds` in `FarmersNetworkService`. For a climapreneur that is the same farmer set. For a supervisor it is `null`, which means no farmer filter.

Opening one farmer uses `canViewFarm` / `getFarm`. Same three checks: see-all role, or `created_by` / `assigned_to`, or `cluster_id` in the assigned clusters. Otherwise the API returns "Not allowed to use this farmer".

Creating or changing the village calls `assertCanUseCluster`. Admin and manager pass. A supervisor or climapreneur must have that cluster in their assignment table. The error is "You can only onboard farmers in clusters assigned to you."

The phone stores the result with no extra role check:

```893:897:Tech/Mobile/services/syncService.ts
async function reconcileFarmersWithServer(userId: string) {
  let data: FarmerRow[];
  try {
    data = await backendFetch<FarmerRow[]>("/farms");
```

| Check | File |
| --- | --- |
| Who sees every farmer | `Tech/Backend/src/farms/farm-visibility.ts` |
| List and one farmer | `Tech/Backend/src/farms/farms.service.ts` |
| Plots, consent, samples of those farmers | `Tech/Backend/src/farmers-network/farmers-network.service.ts` (`visibleFarmIds`, `getFarm`) |
| Phone download | `Tech/Mobile/services/syncService.ts` (`reconcileFarmersWithServer`) |
| Assignment tables | `cluster_supervisors`, `cluster_climapreneurs` |
