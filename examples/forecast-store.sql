-- Table for forecast-store.mts. Run once as the app's server-side database role.
-- Keep primitive_example out of any REST or auto-generated API, and give anonymous
-- roles no access. There are no row policies. The app enforces who can see each row.
-- One statement creates both or neither. It fails if the schema already exists.
CREATE SCHEMA primitive_example
  CREATE TABLE primitive_forecast_requests (
    id text COLLATE "C" PRIMARY KEY, -- Unique across owners. Never reuse one.
    owner text COLLATE "C" NOT NULL CHECK (owner <> ''),
    proposal text COLLATE "C" NOT NULL, -- Exact approved JSON text. Never update it or store credentials.
    state text COLLATE "C" NOT NULL DEFAULT 'pending_approval',
    run_id text COLLATE "C",
    expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '15 minutes'),
    CONSTRAINT valid_state_run_id CHECK (
      (state IN ('pending_approval', 'submission_unknown', 'rejected') AND run_id IS NULL)
      OR (state IN ('submitted', 'mismatch') AND run_id IS NOT NULL AND run_id ~ '^run_[a-f0-9]{32}$')
    )
  );
