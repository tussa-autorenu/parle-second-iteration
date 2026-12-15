-- Do not expose any backend tables through Supabase's HTTP Data API.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Vehicle','TelemetrySnapshot','CommandLog','TeslaConnection','TeslaAccount','TeslaOAuthSession','VehicleShareCode','TemporaryVehicleAccess'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='parle_test_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO parle_test_runtime',t);
      EXECUTE format('CREATE POLICY parle_runtime_access ON %I FOR ALL TO parle_test_runtime USING (true) WITH CHECK (true)',t);
    END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I',t,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
