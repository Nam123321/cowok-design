-- V52__local_account_salutation.sql
-- Adds preferred salutation / address term (e.g. Anh, Chị, Bạn, or custom) to local_account_profiles.
ALTER TABLE local_account_profiles ADD COLUMN salutation TEXT NOT NULL DEFAULT '';
