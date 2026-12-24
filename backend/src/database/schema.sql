-- Users table
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  nickname VARCHAR(100) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255),
  avatar_url VARCHAR(500),
  total_points INTEGER DEFAULT 0,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  email_opt_out BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Drivers table
CREATE TABLE IF NOT EXISTS drivers (
  id SERIAL PRIMARY KEY,
  driver_number INTEGER NOT NULL,
  name VARCHAR(255) NOT NULL,
  name_acronym VARCHAR(3),
  team VARCHAR(255) NOT NULL,
  nationality VARCHAR(100),
  total_points INTEGER DEFAULT 0,
  image_url VARCHAR(500),
  season INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(driver_number, season)
);

-- Races table
CREATE TABLE IF NOT EXISTS races (
  id SERIAL PRIMARY KEY,
  season INTEGER NOT NULL,
  round INTEGER NOT NULL,
  race_name VARCHAR(255) NOT NULL,
  circuit_name VARCHAR(255) NOT NULL,
  country VARCHAR(100) NOT NULL,
  race_date TIMESTAMP NOT NULL,
  qualifying_date TIMESTAMP,
  race_time VARCHAR(20),
  race_type VARCHAR(20) DEFAULT 'main', -- 'sprint' or 'main'
  status VARCHAR(50) DEFAULT 'upcoming', -- upcoming, in_progress, provisional, completed
  provisional_results_sent BOOLEAN DEFAULT FALSE,
  provisional_alert_sent BOOLEAN DEFAULT FALSE,
  final_results_processed BOOLEAN DEFAULT FALSE,
  reminder_sent BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(season, round, race_type)
);

-- Qualifying results table
CREATE TABLE IF NOT EXISTS qualifying_results (
  id SERIAL PRIMARY KEY,
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  q1 VARCHAR(20),
  q2 VARCHAR(20),
  q3 VARCHAR(20),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(race_id, position),
  UNIQUE(race_id, driver_id)
);

-- Predictions table
CREATE TABLE IF NOT EXISTS predictions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  position_1 INTEGER REFERENCES drivers(id),
  position_2 INTEGER REFERENCES drivers(id),
  position_3 INTEGER REFERENCES drivers(id),
  position_4 INTEGER REFERENCES drivers(id),
  position_5 INTEGER REFERENCES drivers(id),
  position_6 INTEGER REFERENCES drivers(id),
  position_7 INTEGER REFERENCES drivers(id),
  position_8 INTEGER REFERENCES drivers(id),
  position_9 INTEGER REFERENCES drivers(id),
  position_10 INTEGER REFERENCES drivers(id),
  dnf_pick INTEGER REFERENCES drivers(id),
  dnf_bonus_points INTEGER DEFAULT 0,
  points_earned INTEGER DEFAULT 0,
  submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_locked BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, race_id)
);

-- Race results table
CREATE TABLE IF NOT EXISTS race_results (
  id SERIAL PRIMARY KEY,
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  points INTEGER NOT NULL,
  status VARCHAR(50), -- finished, dnf, dns, disqualified
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(race_id, position),
  UNIQUE(race_id, driver_id)
);

-- Sprint results table (for sprint race results)
CREATE TABLE IF NOT EXISTS sprint_results (
  id SERIAL PRIMARY KEY,
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  points INTEGER NOT NULL,
  status VARCHAR(50), -- finished, dnf, dns, disqualified
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(race_id, position),
  UNIQUE(race_id, driver_id)
);

-- Sprint predictions table (8 positions for sprint races)
CREATE TABLE IF NOT EXISTS sprint_predictions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  position_1 INTEGER REFERENCES drivers(id),
  position_2 INTEGER REFERENCES drivers(id),
  position_3 INTEGER REFERENCES drivers(id),
  position_4 INTEGER REFERENCES drivers(id),
  position_5 INTEGER REFERENCES drivers(id),
  position_6 INTEGER REFERENCES drivers(id),
  position_7 INTEGER REFERENCES drivers(id),
  position_8 INTEGER REFERENCES drivers(id),
  points_earned INTEGER DEFAULT 0,
  submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_locked BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, race_id)
);

-- Indexes for better performance
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_drivers_season ON drivers(season);
CREATE INDEX IF NOT EXISTS idx_races_season ON races(season);
CREATE INDEX IF NOT EXISTS idx_races_date ON races(race_date);
CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(user_id);
CREATE INDEX IF NOT EXISTS idx_predictions_race ON predictions(race_id);
CREATE INDEX IF NOT EXISTS idx_predictions_user_race ON predictions(user_id, race_id);
CREATE INDEX IF NOT EXISTS idx_race_results_race ON race_results(race_id);
CREATE INDEX IF NOT EXISTS idx_sprint_results_race ON sprint_results(race_id);
CREATE INDEX IF NOT EXISTS idx_qualifying_results_race ON qualifying_results(race_id);
CREATE INDEX IF NOT EXISTS idx_races_type ON races(race_type);
CREATE INDEX IF NOT EXISTS idx_sprint_predictions_user ON sprint_predictions(user_id);
CREATE INDEX IF NOT EXISTS idx_sprint_predictions_race ON sprint_predictions(race_id);
CREATE INDEX IF NOT EXISTS idx_sprint_predictions_user_race ON sprint_predictions(user_id, race_id);

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Triggers for updated_at (drop first to make idempotent)
DROP TRIGGER IF EXISTS update_users_updated_at ON users;
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_drivers_updated_at ON drivers;
CREATE TRIGGER update_drivers_updated_at BEFORE UPDATE ON drivers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_races_updated_at ON races;
CREATE TRIGGER update_races_updated_at BEFORE UPDATE ON races
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_predictions_updated_at ON predictions;
CREATE TRIGGER update_predictions_updated_at BEFORE UPDATE ON predictions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_sprint_predictions_updated_at ON sprint_predictions;
CREATE TRIGGER update_sprint_predictions_updated_at BEFORE UPDATE ON sprint_predictions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- Final classification of a race/sprint as captured from F1's live timing feed,
-- used as one of the sources the results cross-check compares.
CREATE TABLE IF NOT EXISTS race_classifications (
  id SERIAL PRIMARY KEY,
  season INTEGER NOT NULL,
  round INTEGER NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('main', 'sprint')),
  source VARCHAR(20) NOT NULL DEFAULT 'live',
  driver_number INTEGER NOT NULL,
  position INTEGER NOT NULL,
  status VARCHAR(10) NOT NULL,
  laps INTEGER DEFAULT 0,
  final BOOLEAN NOT NULL DEFAULT FALSE,
  captured_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(season, round, kind, driver_number)
);

-- Outcome of the latest cross-check per race, and which outcome the admin was last told about.
CREATE TABLE IF NOT EXISTS result_checks (
  race_id INTEGER PRIMARY KEY REFERENCES races(id) ON DELETE CASCADE,
  verdict VARCHAR(20) NOT NULL,
  detail JSONB,
  notified_signature TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Set once the admin has been told a session's qualifying results are overdue
ALTER TABLE races ADD COLUMN IF NOT EXISTS qualifying_alert_sent BOOLEAN DEFAULT FALSE;

-- Sign-up and departure emails (welcome mail, "new member" / "member left" notice to the admin):
-- every attempt is recorded, so a failure survives a redeploy and gets retried.
CREATE TABLE IF NOT EXISTS email_log (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('welcome', 'member_joined', 'member_left')),
  user_id INTEGER,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_log_status ON email_log(status, updated_at);

-- The log keeps no email addresses: older rows had a recipient column, and notices keep the address in payload only until delivered
ALTER TABLE email_log DROP COLUMN IF EXISTS recipient;
UPDATE email_log SET payload = payload - 'email' WHERE status IN ('sent', 'skipped');

-- Thursday race weekend preview: who has had it for which race, so a re-run (the job runs hourly on
-- Thursdays) only mails whoever is still missing and nobody ever gets it twice. No addresses here.
CREATE TABLE IF NOT EXISTS race_preview_log (
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (race_id, user_id)
);

-- Owner-controlled switches (Pitlane). 'race_preview_auto' = 'on' lets the Thursday job send by itself.
CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The real starting grid (penalties applied), filled in shortly before lights out. Until it
-- exists the prediction list follows the qualifying order.
CREATE TABLE IF NOT EXISTS starting_grid (
  race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (race_id, driver_id),
  UNIQUE (race_id, position)
);

-- Set once the admin has been told a race or sprint is about to start without a starting grid
ALTER TABLE races ADD COLUMN IF NOT EXISTS grid_alert_sent BOOLEAN DEFAULT FALSE;

-- The AI player: when it reported ready for this start, and which warnings the owner has had
ALTER TABLE races ADD COLUMN IF NOT EXISTS ai_ready_at TIMESTAMP;
ALTER TABLE races ADD COLUMN IF NOT EXISTS ai_ready_alert_sent BOOLEAN DEFAULT FALSE;
ALTER TABLE races ADD COLUMN IF NOT EXISTS ai_pick_alert_sent BOOLEAN DEFAULT FALSE;

-- Group play (private poules): groups, who is in them, and two per-player switches.
-- plays_in_main: whether the player appears in the main poule (everyone does today).
-- can_start_groups: whether the owner has allowed this player to start groups.
ALTER TABLE users ADD COLUMN IF NOT EXISTS plays_in_main BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_start_groups BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS groups (
  id SERIAL PRIMARY KEY,
  name VARCHAR(40) NOT NULL,
  name_key VARCHAR(40) NOT NULL UNIQUE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  invite_code VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);

-- Drivers who are not racing a given weekend (illness, a stand-in drives). The weekend is a season
-- and round, so it covers the sprint and the main race. They are left out of the prediction picker.
CREATE TABLE IF NOT EXISTS driver_exclusions (
  season INTEGER NOT NULL,
  round INTEGER NOT NULL,
  driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  replaced_by_driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (season, round, driver_id)
);

-- Weekend flags: every FIA decision document seen on a race weekend (and driver-list differences seen
-- in the live feed), what was read from it, and whether the owner has been emailed about it.
-- fia_checks records each run of the watcher so a silently failing watcher can be noticed.
CREATE TABLE IF NOT EXISTS fia_documents (
  id SERIAL PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  source VARCHAR(10) NOT NULL DEFAULT 'fia',
  event TEXT,
  doc_number INTEGER,
  title TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(10) NOT NULL DEFAULT 'pending',
  kind VARCHAR(20),
  severity VARCHAR(5),
  summary TEXT,
  facts JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempts INTEGER NOT NULL DEFAULT 0,
  read_error TEXT,
  flag_emailed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_fia_documents_published ON fia_documents(published_at DESC);

CREATE TABLE IF NOT EXISTS fia_checks (
  id SERIAL PRIMARY KEY,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ok BOOLEAN NOT NULL,
  found INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  alerted BOOLEAN NOT NULL DEFAULT FALSE
);

-- End-of-season snapshot (decisions.md, "Season wrap-up"): final standings, recap numbers and awards,
-- frozen once. Only numbers and user ids; nickname and avatar are read from the account when shown.
CREATE TABLE IF NOT EXISTS season_snapshots (
  season INTEGER PRIMARY KEY,
  frozen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  players INTEGER NOT NULL,
  main_races INTEGER NOT NULL,
  sprint_races INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS season_recaps (
  season INTEGER NOT NULL REFERENCES season_snapshots(season) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rank INTEGER,
  points INTEGER NOT NULL,
  is_ai BOOLEAN NOT NULL DEFAULT FALSE,
  stats JSONB NOT NULL,
  PRIMARY KEY (season, user_id)
);

CREATE TABLE IF NOT EXISTS season_awards (
  season INTEGER NOT NULL REFERENCES season_snapshots(season) ON DELETE CASCADE,
  award VARCHAR(30) NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value NUMERIC NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (season, award, user_id)
);

-- Who has had the recap mail; not tied to the snapshot, so replacing it never forgets that.
CREATE TABLE IF NOT EXISTS season_recap_log (
  season INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  PRIMARY KEY (season, user_id)
);

-- The champion pick: the drivers' and constructors' champion a player names before the season
-- (decisions.md, "Champion picks"). It stores who was picked, not a drivers row, so a driver sync
-- cannot delete or move it. The points stay 0 until the season freeze.
CREATE TABLE IF NOT EXISTS season_picks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season INTEGER NOT NULL,
  driver_name VARCHAR(255) NOT NULL,
  team_key VARCHAR(50) NOT NULL,
  driver_points INTEGER NOT NULL DEFAULT 0,
  team_points INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, season)
);
