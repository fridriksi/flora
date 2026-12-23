-- Töflur og dálkar úr nýjustu útgáfu vefkerfisins (Hamar/HSK): umferð, aðgangshlutverk, vöktun,
-- skráningarform, gildistími frétta o.fl. Aðeins skilgreiningar, engin gögn.

-- 0015_deildarsidur.sql
CREATE TABLE IF NOT EXISTS club_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'info',
  body TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (club_id, slug)
);
CREATE INDEX IF NOT EXISTS club_pages_club ON club_pages(club_id, sort);
-- 0016_deildarsidur_folk.sql
ALTER TABLE club_pages ADD COLUMN kind TEXT NOT NULL DEFAULT '';
ALTER TABLE club_pages ADD COLUMN people TEXT NOT NULL DEFAULT '[]';
-- 0017_stjornir_deilda.sql
ALTER TABLE committees ADD COLUMN auto TEXT NOT NULL DEFAULT '';
-- 0018_stjornir_folk.sql
ALTER TABLE committees ADD COLUMN people TEXT NOT NULL DEFAULT '[]';
-- 0019_leikir_uppfaert.sql
ALTER TABLE events ADD COLUMN synced_at TEXT;
-- 0021_skipulag_aefinga.sql
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  age TEXT NOT NULL DEFAULT '',
  grade_from INTEGER, 
  grade_to INTEGER,
  gender TEXT NOT NULL DEFAULT '',
  day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  coach TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS plan_items_plan ON plan_items(plan_id, day, start_time);
CREATE TABLE IF NOT EXISTS plan_locations (
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (plan_id, name)
);
-- 0022_skipulag_hopar.sql
CREATE TABLE IF NOT EXISTS plan_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  age_from INTEGER, 
  age_to INTEGER,   
  gender TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  sessions INTEGER NOT NULL DEFAULT 2 CHECK (sessions BETWEEN 1 AND 14),
  duration INTEGER NOT NULL DEFAULT 60, 
  coaches TEXT NOT NULL DEFAULT '',     
  earliest TEXT NOT NULL DEFAULT '',    
  latest TEXT NOT NULL DEFAULT '',      
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS plan_groups_plan ON plan_groups(plan_id);
ALTER TABLE plan_items ADD COLUMN group_id INTEGER REFERENCES plan_groups(id) ON DELETE CASCADE;
ALTER TABLE plan_items ADD COLUMN age_from INTEGER;
ALTER TABLE plan_items ADD COLUMN age_to INTEGER;
ALTER TABLE plans ADD COLUMN weekday_start TEXT NOT NULL DEFAULT '14:00';
ALTER TABLE plans ADD COLUMN weekday_end TEXT NOT NULL DEFAULT '22:00';
ALTER TABLE plans ADD COLUMN weekend_start TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE plans ADD COLUMN weekend_end TEXT NOT NULL DEFAULT '20:00';
-- 0023_skipulag_aldurstimabil.sql
ALTER TABLE plans ADD COLUMN age_bands TEXT NOT NULL DEFAULT '[{"upTo":9,"from":"14:00","until":"17:00"},{"upTo":13,"from":"15:00","until":"19:00"},{"upTo":17,"from":"17:00","until":"21:00"},{"upTo":99,"from":"18:00","until":"22:00"}]';
-- 0024_umferd.sql
CREATE TABLE IF NOT EXISTS stats_pages (day TEXT NOT NULL, path TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, path));
CREATE TABLE IF NOT EXISTS stats_sources (day TEXT NOT NULL, source TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, source));
CREATE TABLE IF NOT EXISTS stats_visitors (day TEXT NOT NULL, hash TEXT NOT NULL, mobile INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, hash));
CREATE TABLE IF NOT EXISTS stats_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
-- 0025_skraningarform.sql
CREATE TABLE IF NOT EXISTS page_forms (
  page_id INTEGER PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  fields TEXT NOT NULL DEFAULT '[]',          
  intro TEXT NOT NULL DEFAULT '',             
  button TEXT NOT NULL DEFAULT '',            
  thanks TEXT NOT NULL DEFAULT '',            
  closed_text TEXT NOT NULL DEFAULT '',       
  is_open INTEGER NOT NULL DEFAULT 1,
  closes_at TEXT,                             
  max_entries INTEGER,                        
  notify_email TEXT NOT NULL DEFAULT '',      
  confirm_email INTEGER NOT NULL DEFAULT 1,   
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS form_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL,
  data TEXT NOT NULL,                         
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS form_entries_page ON form_entries(page_id, created_at);
-- 0026_hlutverk.sql
CREATE TABLE IF NOT EXISTS access_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  areas TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE users ADD COLUMN access_role_id INTEGER REFERENCES access_roles(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN expires_at TEXT;
-- 0027_skjal_texti.sql
ALTER TABLE documents ADD COLUMN content TEXT NOT NULL DEFAULT '';
-- 0028_abler.sql
CREATE TABLE IF NOT EXISTS abler_cache (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '[]',
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE clubs ADD COLUMN abler_division_id INTEGER;
-- 0031_styrktaradilar_deilda.sql
ALTER TABLE sponsors ADD COLUMN club_id INTEGER REFERENCES clubs(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS sponsors_club ON sponsors(club_id);
-- 0037_abler_sidur.sql
ALTER TABLE pages ADD COLUMN abler_division_id INTEGER;
-- 0043_undirsidur_drog.sql
ALTER TABLE club_pages ADD COLUMN status TEXT NOT NULL DEFAULT 'published';
-- 0044_urslit_leikja.sql
ALTER TABLE events ADD COLUMN result TEXT NOT NULL DEFAULT '';
ALTER TABLE results ADD COLUMN score TEXT NOT NULL DEFAULT '';
ALTER TABLE results ADD COLUMN game_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS results_game ON results(game_id) WHERE game_id IS NOT NULL;
-- 0045_abler_fleiri_deildir.sql
ALTER TABLE clubs ADD COLUMN abler_extra_divisions TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN abler_extra_divisions TEXT NOT NULL DEFAULT '';
-- 0046_abler_heiti_hopa.sql
CREATE TABLE IF NOT EXISTS abler_group_names (
  group_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0
);
-- 0047_yfirferd.sql
CREATE TABLE IF NOT EXISTS misraemi (
  id INTEGER PRIMARY KEY,
  section TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'opid',   
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 0048_athugasemdir.sql
CREATE TABLE IF NOT EXISTS athugasemdir (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  author TEXT NOT NULL DEFAULT '',
  club_id INTEGER,
  page TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'opin',
  reply TEXT NOT NULL DEFAULT '',
  replied_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS athugasemdir_status ON athugasemdir(status, created_at);
-- 0050_idkendur.sql
CREATE TABLE IF NOT EXISTS idkendur (
  club_id INTEGER NOT NULL DEFAULT 0,
  group_name TEXT NOT NULL DEFAULT '',
  fjoldi INTEGER NOT NULL DEFAULT 0,
  timabil TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (club_id, group_name)
);
-- 0051_rate_limits.sql
CREATE TABLE IF NOT EXISTS rate_hits (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_hits_key ON rate_hits(key, at);
-- 0052_aefingar_ur_abler.sql
ALTER TABLE clubs ADD COLUMN practices_abler INTEGER NOT NULL DEFAULT 0;
-- 0053_samskipti_kubbar.sql
ALTER TABLE campaigns ADD COLUMN content_json TEXT;
ALTER TABLE campaign_recipients ADD COLUMN claim TEXT;
ALTER TABLE campaign_recipients ADD COLUMN claimed_at TEXT;
ALTER TABLE campaign_recipients ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS campaign_recipients_claim ON campaign_recipients(campaign_id, status, claim);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_recipients_once ON campaign_recipients(campaign_id, email COLLATE NOCASE) WHERE email <> '';
CREATE TABLE IF NOT EXISTS mail_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'kerfi',
  provider TEXT NOT NULL DEFAULT '',
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT,
  opened_at TEXT,
  clicked_at TEXT
);
CREATE INDEX IF NOT EXISTS mail_log_created ON mail_log(created_at DESC);
CREATE INDEX IF NOT EXISTS mail_log_message ON mail_log(message_id);
CREATE INDEX IF NOT EXISTS mail_log_email ON mail_log(to_email);
-- 0054_tengilidir_hlutverk.sql
ALTER TABLE contacts ADD COLUMN roles TEXT NOT NULL DEFAULT '';
-- 0055_sjodir.sql
CREATE TABLE IF NOT EXISTS fund_years (
  year INTEGER NOT NULL,
  fund TEXT NOT NULL,
  budget INTEGER NOT NULL DEFAULT 0,          
  carry INTEGER NOT NULL DEFAULT 0,           
  actual INTEGER,
  PRIMARY KEY (year, fund)
);
CREATE TABLE IF NOT EXISTS fund_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  fund TEXT NOT NULL,
  club_id INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  travel TEXT NOT NULL DEFAULT '',            
  cost INTEGER NOT NULL DEFAULT 0,            
  amount INTEGER NOT NULL DEFAULT 0,          
  max_amount INTEGER,                         
  files TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ny' CHECK (status IN ('ny', 'samthykkt', 'hafnad')),
  awarded INTEGER NOT NULL DEFAULT 0,
  decision_note TEXT NOT NULL DEFAULT '',
  paid_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS fund_requests_year ON fund_requests(year, fund, status);
CREATE INDEX IF NOT EXISTS fund_requests_club ON fund_requests(club_id, year);
CREATE TABLE IF NOT EXISTS fund_awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  fund TEXT NOT NULL,
  club_id INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'beint',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS fund_awards_year ON fund_awards(year, fund, source);
CREATE TABLE IF NOT EXISTS fund_reports (
  year INTEGER NOT NULL,
  payout TEXT NOT NULL,                       
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  idkendur INTEGER NOT NULL DEFAULT 0,        
  aefingagjold INTEGER NOT NULL DEFAULT 0,    
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  accepted INTEGER,                           
  PRIMARY KEY (year, payout, club_id)
);
CREATE TABLE IF NOT EXISTS fund_club_year (
  year INTEGER NOT NULL,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  felix INTEGER NOT NULL DEFAULT 0,           
  adalfundur TEXT,                            
  frettir_ok INTEGER NOT NULL DEFAULT 0,      
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (year, club_id)
);
CREATE TABLE IF NOT EXISTS fund_club_bank (
  club_id INTEGER PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  kennitala TEXT NOT NULL DEFAULT '',
  reikningur TEXT NOT NULL DEFAULT ''
);
-- 0057_skipulag_ferli.sql
ALTER TABLE plans ADD COLUMN step INTEGER NOT NULL DEFAULT 7;
ALTER TABLE plans ADD COLUMN default_duration INTEGER NOT NULL DEFAULT 60;
ALTER TABLE plans ADD COLUMN season_year INTEGER;
ALTER TABLE plans ADD COLUMN facilities TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plans ADD COLUMN clubs TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plan_groups ADD COLUMN pref_from TEXT NOT NULL DEFAULT '';
ALTER TABLE plan_groups ADD COLUMN pref_to TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS plan_clubs (
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  pref_from TEXT NOT NULL DEFAULT '',
  pref_to TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (plan_id, club_id)
);
CREATE TABLE IF NOT EXISTS plan_coaches (
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  available_from TEXT NOT NULL DEFAULT '',
  available_until TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '', 
  PRIMARY KEY (plan_id, name)
);
-- 0058_skipulag_timabil.sql
ALTER TABLE plans ADD COLUMN season_start TEXT;
ALTER TABLE plans ADD COLUMN season_end TEXT;
-- 0059_skipulag_birting.sql
ALTER TABLE plans ADD COLUMN published_at TEXT;
ALTER TABLE plans ADD COLUMN published_clubs TEXT NOT NULL DEFAULT '';
ALTER TABLE plans ADD COLUMN published_backup TEXT NOT NULL DEFAULT '';
-- 0060_skipulag_deila_stad.sql
ALTER TABLE plan_groups ADD COLUMN partner_id INTEGER;
-- 0061_skipulag_hluti_stadar.sql
ALTER TABLE plan_groups ADD COLUMN space INTEGER NOT NULL DEFAULT 1;
-- 0063_notandi_simi.sql
ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
-- 0065_skipulag_dagar.sql
ALTER TABLE plan_clubs ADD COLUMN days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plan_groups ADD COLUMN days INTEGER NOT NULL DEFAULT 0;
-- 0067_skipulag_dagarammi.sql
ALTER TABLE plans ADD COLUMN day_windows TEXT NOT NULL DEFAULT '';
-- 0068_skipulag_hundsa.sql
ALTER TABLE plans ADD COLUMN dismissed TEXT NOT NULL DEFAULT '[]';
-- 0069_frettir_tengingar.sql
ALTER TABLE news ADD COLUMN event_id INTEGER;
ALTER TABLE news ADD COLUMN result_id INTEGER;
ALTER TABLE news ADD COLUMN expires_at TEXT;
CREATE INDEX IF NOT EXISTS news_event ON news(event_id);
CREATE INDEX IF NOT EXISTS news_result ON news(result_id);
-- 0070_enskur_vefur.sql
CREATE TABLE IF NOT EXISTS translations (
  h TEXT PRIMARY KEY,
  src TEXT NOT NULL,
  en TEXT NOT NULL,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 0073_polskur_vefur.sql
CREATE TABLE IF NOT EXISTS translations_pl (
  h TEXT PRIMARY KEY,
  src TEXT NOT NULL,
  pl TEXT NOT NULL,
  back TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL DEFAULT '',
  reviewed INTEGER NOT NULL DEFAULT 0,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS translate_queue (
  lang TEXT NOT NULL,
  path TEXT NOT NULL,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  claimed_at TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lang, path)
);
-- 0074_deildir_greidsluupplysingar.sql
ALTER TABLE clubs ADD COLUMN bank_account TEXT NOT NULL DEFAULT '';
-- 0075_notendur_sidast_a_ferdinni.sql
ALTER TABLE users ADD COLUMN last_seen_at TEXT;
-- 0076_voktun.sql
CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,              
  source TEXT NOT NULL DEFAULT '', 
  message TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '', 
  count INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS error_log_key ON error_log(kind, source, message);
CREATE INDEX IF NOT EXISTS error_log_last ON error_log(last_at);
-- 0077_lysing_leitarvela.sql
ALTER TABLE news ADD COLUMN meta_description TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN meta_description TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN meta_description TEXT NOT NULL DEFAULT '';
-- 0078_umferd_itarleg.sql
ALTER TABLE stats_visitors ADD COLUMN device TEXT NOT NULL DEFAULT '';
ALTER TABLE stats_visitors ADD COLUMN browser TEXT NOT NULL DEFAULT '';
ALTER TABLE stats_visitors ADD COLUMN os TEXT NOT NULL DEFAULT '';
ALTER TABLE stats_visitors ADD COLUMN country TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS stats_hours (day TEXT NOT NULL, hour INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, hour));
CREATE TABLE IF NOT EXISTS stats_entries (day TEXT NOT NULL, source TEXT NOT NULL, path TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, source, path));
CREATE TABLE IF NOT EXISTS stats_notfound (day TEXT NOT NULL, path TEXT NOT NULL, referer TEXT NOT NULL DEFAULT '', hits INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, path, referer));
CREATE TABLE IF NOT EXISTS stats_searches (day TEXT NOT NULL, term TEXT NOT NULL, results INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, term));
CREATE TABLE IF NOT EXISTS stats_downloads (day TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, path));
CREATE TABLE IF NOT EXISTS stats_campaigns (day TEXT NOT NULL, campaign_id INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, campaign_id));
ALTER TABLE stats_visitors ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE stats_visitors ADD COLUMN network TEXT NOT NULL DEFAULT '';
