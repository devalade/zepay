import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import { Schema } from "effect"
import { stackSpecFor } from "./stack-spec.ts"

const Consumer = Schema.Struct({
  queue: Schema.String,
  max_batch_size: Schema.Number,
  max_batch_timeout: Schema.optionalKey(Schema.Number),
  max_retries: Schema.Number,
  dead_letter_queue: Schema.optionalKey(Schema.String)
})

const WranglerConfig = Schema.Struct({
  name: Schema.String,
  compatibility_date: Schema.String,
  compatibility_flags: Schema.Array(Schema.String),
  observability: Schema.Struct({ enabled: Schema.Boolean }),
  triggers: Schema.Struct({ crons: Schema.Array(Schema.String) }),
  vars: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  d1_databases: Schema.Array(
    Schema.Struct({
      binding: Schema.String,
      database_name: Schema.String,
      migrations_dir: Schema.optionalKey(Schema.String)
    })
  ),
  kv_namespaces: Schema.Array(Schema.Struct({ binding: Schema.String })),
  durable_objects: Schema.Struct({
    bindings: Schema.Array(Schema.Struct({ name: Schema.String, class_name: Schema.String }))
  }),
  migrations: Schema.Array(
    Schema.Struct({ new_sqlite_classes: Schema.optionalKey(Schema.Array(Schema.String)) })
  ),
  queues: Schema.Struct({
    producers: Schema.Array(Schema.Struct({ binding: Schema.String, queue: Schema.String })),
    consumers: Schema.Array(Consumer)
  }),
  r2_buckets: Schema.Array(Schema.Struct({ binding: Schema.String, bucket_name: Schema.String })),
  send_email: Schema.Array(Schema.Struct({ name: Schema.String })),
  analytics_engine_datasets: Schema.Array(
    Schema.Struct({ binding: Schema.String, dataset: Schema.String })
  ),
  workflows: Schema.Array(
    Schema.Struct({ name: Schema.String, binding: Schema.String, class_name: Schema.String })
  )
})

const wranglerPath = path.resolve(import.meta.dirname, "../apps/api/wrangler.jsonc")
const wrangler = Schema.decodeUnknownSync(WranglerConfig)(JSON.parse(readFileSync(wranglerPath, "utf8")))
const spec = stackSpecFor("prod")

interface NormalizedConsumer {
  readonly queue: string
  readonly batchSize: number
  readonly maxWaitTimeMs: number
  readonly maxRetries: number
  readonly deadLetterQueue?: string
}

const wranglerConsumer = (consumer: (typeof wrangler.queues.consumers)[number]): NormalizedConsumer => {
  const base = {
    queue: consumer.queue,
    batchSize: consumer.max_batch_size,
    maxWaitTimeMs: (consumer.max_batch_timeout ?? 5) * 1000,
    maxRetries: consumer.max_retries
  }
  return consumer.dead_letter_queue === undefined
    ? base
    : { ...base, deadLetterQueue: consumer.dead_letter_queue }
}

const specConsumer = (consumer: (typeof spec.queues.consumers)[number]): NormalizedConsumer => {
  const base = {
    queue: consumer.queue,
    batchSize: consumer.batchSize,
    maxWaitTimeMs: consumer.maxWaitTimeMs,
    maxRetries: consumer.maxRetries
  }
  return consumer.deadLetterQueue === undefined
    ? base
    : { ...base, deadLetterQueue: consumer.deadLetterQueue }
}

const byKey = <A>(key: (value: A) => string) => (left: A, right: A): number =>
  key(left).localeCompare(key(right))

await describe("the prod Alchemy stack matches the vitest-pool-workers wrangler config", async () => {
  await it("names the same Worker and runtime settings", () => {
    assert.equal(wrangler.name, spec.workerName)
    assert.equal(wrangler.compatibility_date, spec.compatibility.date)
    assert.deepEqual([...wrangler.compatibility_flags].sort(), [...spec.compatibility.flags].sort())
    assert.deepEqual(wrangler.triggers.crons, [...spec.crons])
    assert.equal(wrangler.observability.enabled, spec.observability.enabled)
    assert.equal(spec.host, "zepay.zecreator.com")
    assert.equal(stackSpecFor("dev").host, null)
  })

  await it("binds every worker secret the test configuration overrides", () => {
    assert.deepEqual([...spec.secrets].sort(), ["OPERATOR_TOKEN", "VAULT_KEK", "VAULT_KEY"])
    assert.deepEqual(Object.keys(wrangler.vars ?? {}).sort(), [...spec.secrets].sort())
  })

  await it("declares the same D1 database and cache binding", () => {
    assert.equal(wrangler.d1_databases.length, 1)
    const database = wrangler.d1_databases[0]
    assert.ok(database !== undefined)
    assert.equal(database.binding, spec.d1.binding)
    assert.equal(database.database_name, spec.d1.name)
    assert.equal(
      path.resolve(path.dirname(wranglerPath), database.migrations_dir ?? ""),
      path.resolve(import.meta.dirname, "..", spec.d1.migrationsDir)
    )
    assert.deepEqual(wrangler.kv_namespaces, [{ binding: spec.kv.binding }])
  })

  await it("declares the same SQLite Durable Object classes", () => {
    assert.deepEqual(
      [...wrangler.durable_objects.bindings].sort(byKey((entry) => entry.name)),
      spec.durableObjects
        .map((entry) => ({ name: entry.binding, class_name: entry.className }))
        .sort(byKey((entry) => entry.name))
    )
    assert.deepEqual(
      wrangler.migrations.flatMap((migration) => migration.new_sqlite_classes ?? []).sort(),
      spec.durableObjects.map((entry) => entry.className).sort()
    )
  })

  await it("declares the same queues, consumers and dead letters", () => {
    assert.deepEqual(
      [...wrangler.queues.producers].sort(byKey((entry) => entry.binding)),
      spec.queues.producers
        .map((entry) => ({ binding: entry.binding, queue: entry.queue }))
        .sort(byKey((entry) => entry.binding))
    )
    assert.deepEqual(
      wrangler.queues.consumers.map(wranglerConsumer).sort(byKey((entry) => entry.queue)),
      spec.queues.consumers.map(specConsumer).sort(byKey((entry) => entry.queue))
    )
  })

  await it("declares the same bucket, dataset and workflow", () => {
    assert.deepEqual(
      [...wrangler.r2_buckets].sort(byKey((entry) => entry.binding)),
      [
        { binding: spec.media.binding, bucket_name: spec.media.name },
        { binding: spec.r2.binding, bucket_name: spec.r2.name }
      ].sort(byKey((entry) => entry.binding))
    )
    assert.deepEqual(
      wrangler.send_email.map((entry) => entry.name),
      [spec.email.binding]
    )
    assert.equal(spec.email.sender, "no-reply@zepay.zecreator.com")
    assert.equal(spec.email.capture, false)
    assert.equal(stackSpecFor("dev").email.capture, true)
    assert.deepEqual(wrangler.analytics_engine_datasets, [
      { binding: spec.analytics.binding, dataset: spec.analytics.dataset }
    ])
    assert.deepEqual(wrangler.workflows, [
      {
        name: spec.workflow.name,
        binding: spec.workflow.binding,
        class_name: spec.workflow.className
      }
    ])
  })
})
