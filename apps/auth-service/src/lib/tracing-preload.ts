/**
 * ESM OpenTelemetry preload entrypoint (`node --import ./dist/lib/tracing-preload.js dist/index.js`).
 *
 * Registers OpenTelemetry instrumentation hooks before Fastify, Postgres, or
 * ioredis modules are imported. When OTEL_EXPORTER_OTLP_ENDPOINT is unset this
 * file performs zero imports and exits immediately.
 */
if (process.env['OTEL_EXPORTER_OTLP_ENDPOINT']) {
  const { initTracing } = await import('./tracing.js');
  await initTracing();
}
