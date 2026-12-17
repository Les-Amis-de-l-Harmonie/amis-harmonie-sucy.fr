/** alias est un identifiant SQL interne. Toutes les versions doivent appartenir au même essai. */
export function testedRealSql(alias: "w" | "comm_waves"): string {
  return `EXISTS (SELECT 1 FROM comm_test_sends t JOIN comm_wave_versions v
    ON v.id=t.wave_version_id AND v.wave_id=${alias}.id AND v.content_hash=t.content_hash
    WHERE t.wave_id=${alias}.id AND t.frozen_hash=${alias}.frozen_hash AND t.transport='gmail'
      AND t.status='accepted' AND t.trial_id IS NOT NULL GROUP BY t.trial_id
    HAVING count(DISTINCT v.id)=(SELECT count(*) FROM comm_wave_versions v2 WHERE v2.wave_id=${alias}.id))`;
}
