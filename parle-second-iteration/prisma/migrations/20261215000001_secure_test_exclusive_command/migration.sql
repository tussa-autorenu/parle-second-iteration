CREATE UNIQUE INDEX "CommandLog_one_pending_per_vehicle" ON "CommandLog" ("vehicleId") WHERE "result" = 'PENDING';
