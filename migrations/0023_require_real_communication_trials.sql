-- Migration number: 0023 	 2026-12-17T03:24:10.337Z
-- Les essais historiques étaient tous simulés. trial_id groupe les versions d'un même essai.
ALTER TABLE comm_test_sends ADD COLUMN transport TEXT NOT NULL DEFAULT 'simulated';
ALTER TABLE comm_test_sends ADD COLUMN trial_id TEXT;

CREATE INDEX IF NOT EXISTS idx_comm_test_sends_real_trial
  ON comm_test_sends(wave_id, frozen_hash, trial_id, wave_version_id)
  WHERE status = 'accepted' AND transport = 'gmail' AND trial_id IS NOT NULL;

UPDATE comm_waves SET status='frozen', tested_hash=NULL, tested_at=NULL,
  approved_hash=NULL, approved_at=NULL, approved_by=NULL, block_reason=NULL,
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status IN ('tested','approved');
