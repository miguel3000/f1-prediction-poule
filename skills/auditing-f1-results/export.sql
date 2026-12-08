-- Everything audit.py needs for one season (psql variable :season). Reads only.
-- Players appear as id and nickname: no email address leaves the database.
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
SELECT json_build_object(
  'season', :season,
  'races', (SELECT json_agg(r) FROM (
    SELECT id, round, race_name, race_type, status FROM races WHERE season = :season ORDER BY race_date) r),
  -- the car number and season are how F1DB rows find their driver
  'drivers', (SELECT json_agg(d) FROM (
    SELECT id, name_acronym AS code, driver_number AS number, season FROM drivers) d),
  'race_results', (SELECT json_agg(x) FROM (
    SELECT rr.race_id, rr.position, rr.driver_id, rr.status
    FROM race_results rr JOIN races r ON r.id = rr.race_id WHERE r.season = :season) x),
  'sprint_results', (SELECT json_agg(x) FROM (
    SELECT sr.race_id, sr.position, sr.driver_id, sr.status
    FROM sprint_results sr JOIN races r ON r.id = sr.race_id WHERE r.season = :season) x),
  'predictions', (SELECT json_agg(p) FROM (
    SELECT p.race_id, p.user_id, p.dnf_pick, p.points_earned,
           ARRAY[position_1, position_2, position_3, position_4, position_5,
                 position_6, position_7, position_8, position_9, position_10] AS picks
    FROM predictions p JOIN races r ON r.id = p.race_id WHERE r.season = :season) p),
  'sprint_predictions', (SELECT json_agg(p) FROM (
    SELECT p.race_id, p.user_id, p.points_earned,
           ARRAY[position_1, position_2, position_3, position_4,
                 position_5, position_6, position_7, position_8] AS picks
    FROM sprint_predictions p JOIN races r ON r.id = p.race_id WHERE r.season = :season) p),
  'players', (SELECT json_agg(u) FROM (SELECT id, nickname FROM users) u),
  'frozen', (SELECT json_agg(f) FROM (SELECT user_id, points FROM season_recaps WHERE season = :season) f)
);
