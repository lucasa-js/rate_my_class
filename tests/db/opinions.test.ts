import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, createDb, type Db } from './harness'

const ROOT = path.resolve(__dirname, '../..')
const read = (p: string) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'))

describe('external opinions (imported PDFs)', () => {
  let db: Db
  beforeAll(async () => {
    db = await createDb()
    await as(db, { role: 'service_role' }, 'select public.import_catalogue($1::jsonb)', [read('data/catalogue/uci-2026-27.json')])
  }, 120_000)

  for (const file of ['data/opinions/uci-cs-class-opinions.json', 'data/opinions/uci-ics-discord-class-opinions.json']) {
    it(`imports ${path.basename(file)} with attribution, links every entry, and is repeatable`, async () => {
      const payload = read(file)
      const svc = { role: 'service_role' as const }
      await as(db, svc, 'select public.import_external_opinions($1::jsonb)', [payload])
      const r = await as<{ r: { imported: number; not_linked_to_a_course: number } }>(db, svc, 'select public.import_external_opinions($1::jsonb) r', [payload])
      expect(r.rows[0].r.imported).toBe(payload.opinions.length)
      expect(r.rows[0].r.not_linked_to_a_course).toBe(0)
      const n = await db.query<{ n: number }>(
        `select count(*)::int n from external_opinions o join external_opinion_sources s on s.id = o.source_id where s.slug = $1`,
        [payload.source.slug],
      )
      expect(n.rows[0].n).toBe(payload.opinions.length)
    })
  }

  it('creates no reviews and no ratings', async () => {
    const r = await db.query<{ n: number }>('select count(*)::int n from reviews')
    expect(r.rows[0].n).toBe(0)
    const cs = await as<{ s: { review_count: number } }>(db, { role: 'anon' },
      `select course_stats((select id from courses where code = 'COMPSCI 161')) s`)
    expect(cs.rows[0].s.review_count).toBe(0)
  })

  it('is publicly readable but not writable by users', async () => {
    const rows = await as(db, { role: 'anon' }, 'select body from external_opinions limit 1')
    expect(rows.rows).toHaveLength(1)
    await expect(as(db, { role: 'anon' }, `delete from external_opinions`)).rejects.toThrow()
  })
})
