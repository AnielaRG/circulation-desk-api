-- Demo data for local development: books, members and loans in every status.
-- Run against the development database after the API has applied its migrations:
--   docker compose exec -T db psql -U postgres -d circulation_desk < docker/seed-dev.sql
-- Ids are fixed and inserts skip existing rows, so running it again changes nothing.
-- Loan dates are relative to now(), so overdue loans are overdue whenever it first runs.
-- It respects the API's rules: one active loan per book, at most 3 per member,
-- and a due date 14 days after the loan date.

BEGIN;

INSERT INTO books (id, isbn, title, author, published_year) VALUES
  ('10000000-0000-4000-8000-000000000001', '978-0-00-000001-0', 'Pan Tadeusz', 'Adam Mickiewicz', 1834),
  ('10000000-0000-4000-8000-000000000002', '978-0-00-000002-0', 'Lalka', 'Bolesław Prus', 1890),
  ('10000000-0000-4000-8000-000000000003', '978-0-00-000003-0', 'Quo Vadis', 'Henryk Sienkiewicz', 1896),
  ('10000000-0000-4000-8000-000000000004', '978-0-00-000004-0', 'Chłopi', 'Władysław Reymont', 1904),
  ('10000000-0000-4000-8000-000000000005', '978-0-00-000005-0', 'Pride and Prejudice', 'Jane Austen', 1813),
  ('10000000-0000-4000-8000-000000000006', '978-0-00-000006-0', 'Frankenstein', 'Mary Shelley', 1818),
  ('10000000-0000-4000-8000-000000000007', '978-0-00-000007-0', 'Moby-Dick', 'Herman Melville', 1851),
  ('10000000-0000-4000-8000-000000000008', '978-0-00-000008-0', 'The Time Machine', 'H. G. Wells', 1895)
ON CONFLICT (id) DO NOTHING;

INSERT INTO members (id, name, email) VALUES
  ('20000000-0000-4000-8000-000000000001', 'Anna Nowak', 'anna.nowak@example.com'),
  ('20000000-0000-4000-8000-000000000002', 'Jan Kowalski', 'jan.kowalski@example.com'),
  ('20000000-0000-4000-8000-000000000003', 'Maria Wiśniewska', 'maria.wisniewska@example.com'),
  ('20000000-0000-4000-8000-000000000004', 'Piotr Zieliński', 'piotr.zielinski@example.com')
ON CONFLICT (id) DO NOTHING;

-- (id, book, member, days ago it was loaned, days ago it was returned or null)
INSERT INTO loans (id, book_id, member_id, loaned_at, due_at, returned_at)
SELECT
  l.id::uuid,
  l.book_id::uuid,
  l.member_id::uuid,
  now() - make_interval(days => l.loaned_days_ago),
  now() - make_interval(days => l.loaned_days_ago) + interval '14 days',
  CASE WHEN l.returned_days_ago IS NULL THEN NULL
       ELSE now() - make_interval(days => l.returned_days_ago) END
FROM (VALUES
  -- Anna: two overdue loans and one returned
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 30, NULL),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 20, NULL),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 60, 50),
  -- Jan: one overdue loan and one current
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 16, NULL),
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000002', 3, NULL),
  -- Maria: one current loan and two returned
  ('30000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000003', 5, NULL),
  ('30000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003', 40, 30),
  ('30000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000003', 25, 15)
  -- Piotr has no loans; Chłopi and The Time Machine are not on loan
) AS l(id, book_id, member_id, loaned_days_ago, returned_days_ago)
ON CONFLICT (id) DO NOTHING;

COMMIT;
