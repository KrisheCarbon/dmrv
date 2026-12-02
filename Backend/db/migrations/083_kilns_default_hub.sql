-- For now every kiln is a hub kiln. A kiln can be marked mobile later.
-- Closing the open period keeps the earlier hub or mobile stretch.

update kontikkis
set
  use_history = (
    select coalesce(
      jsonb_agg(
        case
          when period->>'to' is null
            then jsonb_set(period, '{to}', to_jsonb(now()))
          else period
        end
        order by ordinality
      ),
      '[]'::jsonb
    )
    from jsonb_array_elements(coalesce(use_history, '[]'::jsonb))
      with ordinality as history(period, ordinality)
  ) || jsonb_build_array(
    jsonb_build_object('use', 'hub', 'from', now(), 'to', null)
  ),
  use_model = 'hub'
where use_model is distinct from 'hub';

alter table kontikkis alter column use_model set default 'hub';
