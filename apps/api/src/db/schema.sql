-- Vedic Spas - fully normalized MariaDB schema.
-- Lookup tables at the top are static: they are loaded into in-memory arrays
-- by the API at startup (see src/cache/staticCache.ts).

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS payment_events, wishlist_items, answers, questions,
  contact_messages, site_settings, online_consultation_views,
  spa_edit_events, featured_spa_events, featured_spas,
  review_moderation_events, review_photos, review_responses, reviews, bookings, program_batches, program_runs, retreat_slots, treatments,
  spa_closures, spa_open_hours, spa_photos, spa_amenities, spa_languages, spa_dietary_options,
  spa_accommodation_types, spa_inquiries, spa_claim_notes, spa_claim_otps, spa_claims, spas, vendors,
  users, booking_statuses, payment_modes, treatment_categories, amenities,
  languages, dietary_options, accommodation_types, photo_categories, treatment_medical_conditions,
  medical_conditions, medical_condition_categories, review_photo_flags,
  cities, countries, currencies, roles;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------------
-- Static lookup tables (cached in memory at startup)
-- ---------------------------------------------------------------------------

CREATE TABLE roles (
  id TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(16) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE currencies (
  id TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code CHAR(3) NOT NULL UNIQUE,
  symbol VARCHAR(4) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE countries (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  iso2 CHAR(2) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE cities (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  country_id SMALLINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  lat DECIMAL(9,6) NOT NULL,
  lng DECIMAL(9,6) NOT NULL,
  photo_url VARCHAR(500) NULL,
  show_on_home TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_city (country_id, name),
  CONSTRAINT fk_city_country FOREIGN KEY (country_id) REFERENCES countries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE amenities (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE,
  icon VARCHAR(40) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE languages (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE dietary_options (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE,
  origin ENUM('admin','store') NOT NULL DEFAULT 'admin',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_suspended TINYINT(1) NOT NULL DEFAULT 0,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE accommodation_types (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE treatment_categories (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE medical_condition_categories (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE medical_conditions (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  category_id SMALLINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL UNIQUE,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  KEY idx_mc_category (category_id),
  CONSTRAINT fk_mc_category FOREIGN KEY (category_id) REFERENCES medical_condition_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payment_modes (
  id TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(64) NOT NULL,
  description VARCHAR(255) NOT NULL,
  requires_online_payment TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE booking_statuses (
  id TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Users and vendors
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  role_id TINYINT UNSIGNED NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NULL, -- NULL for OAuth-only accounts
  name VARCHAR(120) NOT NULL,
  username VARCHAR(60) NOT NULL UNIQUE,
  avatar_url VARCHAR(500) NULL,
  bio TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE vendors (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  business_name VARCHAR(160) NOT NULL,
  -- New vendors require admin approval before they can publish listings.
  status ENUM('pending','approved','suspended') NOT NULL DEFAULT 'pending',
  stripe_account_id VARCHAR(64) NULL,
  stripe_onboarded TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vendor_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Spas
-- ---------------------------------------------------------------------------

CREATE TABLE spas (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  vendor_id BIGINT UNSIGNED NULL,
  origin ENUM('vendor','admin','imported') NOT NULL DEFAULT 'vendor',
  clinic_code CHAR(6) NOT NULL UNIQUE, -- AA + 4 digits, e.g. AA0842
  slug VARCHAR(160) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  short_description VARCHAR(300) NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  address_line VARCHAR(255) NOT NULL,
  postal_code VARCHAR(20) NOT NULL DEFAULT '',
  country_id SMALLINT UNSIGNED NULL,
  state VARCHAR(100) NOT NULL DEFAULT '',
  city_name VARCHAR(100) NOT NULL DEFAULT '',
  city_id INT UNSIGNED NULL,
  lat DECIMAL(9,6) NULL,
  lng DECIMAL(9,6) NULL,
  phone VARCHAR(32) NULL,
  email VARCHAR(255) NULL,
  website VARCHAR(500) NULL,
  offers_online_consultation TINYINT(1) NOT NULL DEFAULT 0,
  online_consultation_url VARCHAR(500) NULL,
  shopify_collection_handle VARCHAR(160) NULL,
  payment_mode_id TINYINT UNSIGNED NOT NULL,
  deposit_bps SMALLINT UNSIGNED NULL,      -- only for payment mode 'deposit' (e.g. 2000 = 20%)
  booking_fee_minor INT UNSIGNED NULL,     -- only for payment mode 'booking_fee'
  currency_id TINYINT UNSIGNED NOT NULL,
  is_published TINYINT(1) NOT NULL DEFAULT 0,
  published_at DATETIME NULL,
  airport_pickup ENUM('on_request','not_available') NULL,
  accommodation_other VARCHAR(200) NULL,
  accessibility TEXT NULL,
  family_accommodation ENUM('on_request','not_available') NULL,
  amenities_other TEXT NULL,
  treatment_names TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL,
  updated_by_user_id BIGINT UNSIGNED NULL,
  KEY idx_spa_city (city_id),
  KEY idx_spa_geo (lat, lng),
  KEY idx_spa_origin (origin),
  CONSTRAINT fk_spa_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id),
  CONSTRAINT fk_spa_country FOREIGN KEY (country_id) REFERENCES countries(id),
  CONSTRAINT fk_spa_city FOREIGN KEY (city_id) REFERENCES cities(id),
  CONSTRAINT fk_spa_payment_mode FOREIGN KEY (payment_mode_id) REFERENCES payment_modes(id),
  CONSTRAINT fk_spa_currency FOREIGN KEY (currency_id) REFERENCES currencies(id),
  CONSTRAINT fk_spa_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_edit_events (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  action ENUM('updated','photo_added','photo_removed') NOT NULL DEFAULT 'updated',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id BIGINT UNSIGNED NULL,
  KEY idx_see_spa (spa_id, created_at),
  CONSTRAINT fk_see_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_see_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE online_consultation_views (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  open_id CHAR(36) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ocv_open (open_id),
  KEY idx_ocv_spa (spa_id, created_at),
  KEY idx_ocv_user (user_id),
  CONSTRAINT fk_ocv_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_ocv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE featured_spas (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  display_order SMALLINT UNSIGNED NOT NULL,
  admin_notes VARCHAR(1000) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by_user_id BIGINT UNSIGNED NULL,
  updated_by_user_id BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_featured_spa (spa_id),
  KEY idx_featured_order (display_order),
  CONSTRAINT fk_featured_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_featured_created_by FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_featured_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE featured_spa_events (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  action ENUM('featured','removed') NOT NULL,
  display_order SMALLINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id BIGINT UNSIGNED NULL,
  KEY idx_fse_spa (spa_id, created_at),
  CONSTRAINT fk_fse_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_fse_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_claims (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  vendor_id BIGINT UNSIGNED NOT NULL,
  status ENUM('draft','pending','approved','rejected') NOT NULL DEFAULT 'draft',
  contact_name VARCHAR(160) NOT NULL DEFAULT '',
  contact_email VARCHAR(255) NOT NULL DEFAULT '',
  contact_phone VARCHAR(32) NOT NULL DEFAULT '',
  relationship VARCHAR(80) NOT NULL DEFAULT '',
  notes TEXT NULL,
  document_path VARCHAR(500) NULL,
  document_name VARCHAR(255) NULL,
  document_mime VARCHAR(80) NULL,
  otp_verified_at DATETIME NULL,
  submitted_at DATETIME NULL,
  decided_at DATETIME NULL,
  decided_by_user_id BIGINT UNSIGNED NULL,
  rejection_note TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_spa_claims_spa (spa_id, status),
  KEY idx_spa_claims_vendor (vendor_id, status),
  CONSTRAINT fk_spa_claim_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_spa_claim_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id),
  CONSTRAINT fk_spa_claim_decided_by FOREIGN KEY (decided_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_claim_otps (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  claim_id BIGINT UNSIGNED NOT NULL,
  email VARCHAR(255) NOT NULL,
  code CHAR(6) NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_claim_otps_claim (claim_id, created_at),
  CONSTRAINT fk_claim_otp_claim FOREIGN KEY (claim_id) REFERENCES spa_claims(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_claim_notes (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  claim_id BIGINT UNSIGNED NOT NULL,
  admin_user_id BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_claim_notes_claim (claim_id, created_at),
  CONSTRAINT fk_claim_note_claim FOREIGN KEY (claim_id) REFERENCES spa_claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_claim_note_admin FOREIGN KEY (admin_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_inquiries (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(160) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(32) NULL,
  service ENUM('consultation','massage','general_enquiry') NULL,
  timeframe ENUM('this_week','this_month','exploring') NULL,
  share_consent TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_spa_inquiries_spa (spa_id, created_at),
  KEY idx_spa_inquiries_email (email),
  CONSTRAINT fk_spa_inquiry_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_amenities (
  spa_id BIGINT UNSIGNED NOT NULL,
  amenity_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (spa_id, amenity_id),
  CONSTRAINT fk_sa_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_sa_amenity FOREIGN KEY (amenity_id) REFERENCES amenities(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_languages (
  spa_id BIGINT UNSIGNED NOT NULL,
  language_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (spa_id, language_id),
  CONSTRAINT fk_sl_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_sl_lang FOREIGN KEY (language_id) REFERENCES languages(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_dietary_options (
  spa_id BIGINT UNSIGNED NOT NULL,
  dietary_option_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (spa_id, dietary_option_id),
  CONSTRAINT fk_sdo_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdo_diet FOREIGN KEY (dietary_option_id) REFERENCES dietary_options(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_accommodation_types (
  spa_id BIGINT UNSIGNED NOT NULL,
  accommodation_type_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (spa_id, accommodation_type_id),
  CONSTRAINT fk_sat_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_sat_type FOREIGN KEY (accommodation_type_id) REFERENCES accommodation_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE photo_categories (
  id SMALLINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL UNIQUE,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_photos (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  -- Filesystem path or remote URL — never store the image bytes (BLOB) here.
  url VARCHAR(500) NOT NULL,
  alt VARCHAR(200) NOT NULL DEFAULT '', -- image title / short caption
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  category_id SMALLINT UNSIGNED NULL,
  KEY idx_photo_spa (spa_id, sort_order),
  KEY idx_photo_category (category_id),
  CONSTRAINT fk_photo_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_spa_photo_category FOREIGN KEY (category_id) REFERENCES photo_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_open_hours (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL, -- 0 = Sunday ... 6 = Saturday
  open_time TIME NOT NULL,
  close_time TIME NOT NULL,
  UNIQUE KEY uq_hours (spa_id, weekday),
  CONSTRAINT fk_hours_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spa_closures (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  reason VARCHAR(200) NOT NULL DEFAULT '',
  KEY idx_closure_spa (spa_id, date_from, date_to),
  CONSTRAINT fk_closure_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Treatments (sessions, weekday-start retreats, dated special programs)
-- ---------------------------------------------------------------------------

CREATE TABLE treatments (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  category_id SMALLINT UNSIGNED NOT NULL,
  kind ENUM('session','retreat','program') NOT NULL DEFAULT 'session',
  name VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  duration_minutes SMALLINT UNSIGNED NULL, -- sessions only
  duration_days TINYINT UNSIGNED NULL,     -- retreats and special programs
  retreat_weekdays TINYINT UNSIGNED NULL,  -- bitmask, bit 0 = Sunday
  retreat_capacity SMALLINT UNSIGNED NULL, -- people starting a given weekday
  price_minor INT UNSIGNED NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  KEY idx_treatment_spa (spa_id),
  CONSTRAINT fk_treatment_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_treatment_category FOREIGN KEY (category_id) REFERENCES treatment_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE treatment_medical_conditions (
  treatment_id BIGINT UNSIGNED NOT NULL,
  medical_condition_id SMALLINT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (treatment_id, medical_condition_id),
  CONSTRAINT fk_tmc_treatment FOREIGN KEY (treatment_id) REFERENCES treatments(id) ON DELETE CASCADE,
  CONSTRAINT fk_tmc_condition FOREIGN KEY (medical_condition_id) REFERENCES medical_conditions(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE retreat_slots (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  treatment_id BIGINT UNSIGNED NOT NULL,
  start_date DATE NOT NULL,
  capacity SMALLINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_retreat_slot (treatment_id, start_date),
  CONSTRAINT fk_rslot_treatment FOREIGN KEY (treatment_id) REFERENCES treatments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE program_runs (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  treatment_id BIGINT UNSIGNED NOT NULL,
  start_date DATE NOT NULL,
  UNIQUE KEY uq_program_run (treatment_id, start_date),
  CONSTRAINT fk_prun_treatment FOREIGN KEY (treatment_id) REFERENCES treatments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE program_batches (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id BIGINT UNSIGNED NOT NULL,
  label VARCHAR(80) NOT NULL DEFAULT '',
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  capacity SMALLINT UNSIGNED NOT NULL,
  KEY idx_pbatch_run (run_id),
  CONSTRAINT fk_pbatch_run FOREIGN KEY (run_id) REFERENCES program_runs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Bookings and payments
-- ---------------------------------------------------------------------------

CREATE TABLE bookings (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(24) NOT NULL UNIQUE, -- CLINIC_ID-YYMMDD-SUFFIX, e.g. AA0842-260919-X9P2
  user_id BIGINT UNSIGNED NOT NULL,
  spa_id BIGINT UNSIGNED NOT NULL,
  treatment_id BIGINT UNSIGNED NOT NULL,
  status_id TINYINT UNSIGNED NOT NULL,
  payment_mode_id TINYINT UNSIGNED NOT NULL, -- snapshot of the spa's mode at booking time
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  party_size TINYINT UNSIGNED NOT NULL DEFAULT 1,
  total_minor INT UNSIGNED NOT NULL,
  paid_minor INT UNSIGNED NOT NULL DEFAULT 0,
  platform_fee_minor INT UNSIGNED NOT NULL DEFAULT 0,
  currency_id TINYINT UNSIGNED NOT NULL,
  stripe_payment_intent_id VARCHAR(64) NULL,
  program_batch_id BIGINT UNSIGNED NULL,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_booking_user (user_id),
  KEY idx_booking_spa_time (spa_id, starts_at, ends_at),
  CONSTRAINT fk_booking_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_booking_spa FOREIGN KEY (spa_id) REFERENCES spas(id),
  CONSTRAINT fk_booking_treatment FOREIGN KEY (treatment_id) REFERENCES treatments(id),
  CONSTRAINT fk_booking_status FOREIGN KEY (status_id) REFERENCES booking_statuses(id),
  CONSTRAINT fk_booking_payment_mode FOREIGN KEY (payment_mode_id) REFERENCES payment_modes(id),
  CONSTRAINT fk_booking_currency FOREIGN KEY (currency_id) REFERENCES currencies(id),
  CONSTRAINT fk_booking_pbatch FOREIGN KEY (program_batch_id) REFERENCES program_batches(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payment_events (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  stripe_event_id VARCHAR(64) NOT NULL UNIQUE,
  type VARCHAR(64) NOT NULL,
  amount_minor INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pe_booking FOREIGN KEY (booking_id) REFERENCES bookings(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Reviews, Q&A, wishlists
-- ---------------------------------------------------------------------------

CREATE TABLE reviews (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  booking_id BIGINT UNSIGNED NULL,
  rating DECIMAL(2,1) NOT NULL,
  rating_treatments DECIMAL(2,1) NULL,
  rating_practitioners DECIMAL(2,1) NULL,
  rating_staff DECIMAL(2,1) NULL,
  rating_food DECIMAL(2,1) NULL,
  rating_accommodations DECIMAL(2,1) NULL,
  rating_cleanliness DECIMAL(2,1) NULL,
  rating_location DECIMAL(2,1) NULL,
  rating_transport DECIMAL(2,1) NULL,
  rating_communication DECIMAL(2,1) NULL,
  rating_value DECIMAL(2,1) NULL,
  recommends TINYINT(1) NULL,
  confirmed_genuine TINYINT(1) NOT NULL DEFAULT 1,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  visited_on DATE NULL,
  status ENUM('published','hidden') NOT NULL DEFAULT 'published',
  moderated_at DATETIME NULL,
  moderated_by BIGINT UNSIGNED NULL,
  moderation_reason VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  edited_at DATETIME NULL,
  KEY idx_review_spa (spa_id, status, created_at),
  KEY idx_review_user (user_id),
  CONSTRAINT fk_review_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_review_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_review_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
  CONSTRAINT fk_review_moderator FOREIGN KEY (moderated_by) REFERENCES users(id),
  CONSTRAINT chk_rating CHECK (rating IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_treatments CHECK (rating_treatments IS NULL OR rating_treatments IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_practitioners CHECK (rating_practitioners IS NULL OR rating_practitioners IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_staff CHECK (rating_staff IS NULL OR rating_staff IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_food CHECK (rating_food IS NULL OR rating_food IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_accommodations CHECK (rating_accommodations IS NULL OR rating_accommodations IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_cleanliness CHECK (rating_cleanliness IS NULL OR rating_cleanliness IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_location CHECK (rating_location IS NULL OR rating_location IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_transport CHECK (rating_transport IS NULL OR rating_transport IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_communication CHECK (rating_communication IS NULL OR rating_communication IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)),
  CONSTRAINT chk_rating_value CHECK (rating_value IS NULL OR rating_value IN (1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE review_responses (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  review_id BIGINT UNSIGNED NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL, -- the vendor user replying
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_rr_review FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE CASCADE,
  CONSTRAINT fk_rr_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE review_photos (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  review_id BIGINT UNSIGNED NOT NULL,
  url VARCHAR(500) NOT NULL,
  alt VARCHAR(200) NOT NULL DEFAULT '',
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  hidden_at DATETIME NULL,
  hidden_by BIGINT UNSIGNED NULL,
  KEY idx_rphoto_review (review_id, sort_order),
  KEY idx_rphoto_hidden (hidden_at),
  CONSTRAINT fk_rphoto_review FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE CASCADE,
  CONSTRAINT fk_rphoto_hidden_by FOREIGN KEY (hidden_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE review_photo_flags (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  photo_id BIGINT UNSIGNED NOT NULL,
  spa_id BIGINT UNSIGNED NOT NULL,
  flagged_by BIGINT UNSIGNED NOT NULL,
  status ENUM('open','dismissed','removed') NOT NULL DEFAULT 'open',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  resolved_by BIGINT UNSIGNED NULL,
  KEY idx_rpf_status (status, created_at),
  KEY idx_rpf_photo (photo_id),
  CONSTRAINT fk_rpf_photo FOREIGN KEY (photo_id) REFERENCES review_photos(id) ON DELETE CASCADE,
  CONSTRAINT fk_rpf_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_rpf_flagged_by FOREIGN KEY (flagged_by) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_rpf_resolved_by FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE review_moderation_events (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  review_id BIGINT UNSIGNED NOT NULL,
  admin_user_id BIGINT UNSIGNED NOT NULL,
  from_status ENUM('published','hidden') NULL,
  to_status ENUM('published','hidden') NOT NULL,
  reason VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rme_review (review_id, created_at),
  CONSTRAINT fk_rme_review FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE CASCADE,
  CONSTRAINT fk_rme_admin FOREIGN KEY (admin_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE questions (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  spa_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_question_spa (spa_id, created_at),
  CONSTRAINT fk_q_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE,
  CONSTRAINT fk_q_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE answers (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  question_id BIGINT UNSIGNED NOT NULL,
  parent_answer_id BIGINT UNSIGNED NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  is_vendor TINYINT(1) NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_answer_parent (parent_answer_id),
  CONSTRAINT fk_a_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
  CONSTRAINT fk_a_parent FOREIGN KEY (parent_answer_id) REFERENCES answers(id) ON DELETE CASCADE,
  CONSTRAINT fk_a_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE wishlist_items (
  user_id BIGINT UNSIGNED NOT NULL,
  spa_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, spa_id),
  CONSTRAINT fk_wl_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_wl_spa FOREIGN KEY (spa_id) REFERENCES spas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Site settings (key/value, cached in memory) and contact form
-- ---------------------------------------------------------------------------

CREATE TABLE site_settings (
  setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
  setting_value VARCHAR(500) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE contact_messages (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(32) NOT NULL,
  subject VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_contact_created (created_at),
  KEY idx_contact_read (is_read),
  CONSTRAINT fk_contact_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Outbound email log (isolated: no foreign keys; safe to purge)
-- ---------------------------------------------------------------------------

CREATE TABLE email_log (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  email_type VARCHAR(64) NOT NULL,
  to_email VARCHAR(255) NOT NULL,
  from_email VARCHAR(255) NOT NULL DEFAULT '',
  subject VARCHAR(255) NOT NULL,
  html_body MEDIUMTEXT NOT NULL,
  text_body TEXT NOT NULL,
  status ENUM('sent','skipped','failed') NOT NULL,
  error VARCHAR(500) NULL,
  KEY idx_email_log_sent (sent_at),
  KEY idx_email_log_to (to_email),
  KEY idx_email_log_type (email_type),
  KEY idx_email_log_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE email_unsubscribes (
  email VARCHAR(255) NOT NULL PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
