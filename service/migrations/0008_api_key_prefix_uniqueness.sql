-- Key prefixes are the non-secret operator handle used for key inventory
-- and revocation. They must identify exactly one credential globally.
CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_key_prefix_unique
  ON api_keys (key_prefix);
