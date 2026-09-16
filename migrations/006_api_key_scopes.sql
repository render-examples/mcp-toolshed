-- Resource scoping for API keys.
--
-- Roles answer "which tools may this key call". They do not answer "which
-- resources may it touch", so any key that can reach render.* can act on every
-- workspace the shared RENDER_API_KEY can see. This table narrows that.
--
-- A key with no rows for a provider is unrestricted on that provider, so
-- scoping is opt-in and existing keys keep working. Add a row and the key is
-- restricted to exactly the resources listed.

CREATE TABLE IF NOT EXISTS api_key_scopes (
  api_key_id INTEGER NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (api_key_id, provider_id, resource_id)
);

CREATE INDEX IF NOT EXISTS api_key_scopes_key_idx
  ON api_key_scopes (api_key_id);
