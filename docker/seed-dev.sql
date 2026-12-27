-- Demo data for local development: books, copies, members and loans in every status.
-- Run against the development database after the API has applied its migrations:
--   docker compose exec -T db psql -U postgres -d circulation_desk < docker/seed-dev.sql
-- Ids are fixed and inserts skip existing rows, so running it again changes nothing,
-- also on a database that was seeded before copies existed: the migration gave each
-- of its books one copy and pointed its loans at it, and a book that already has
-- a copy gets no further first copy here.
-- They are random UUIDs, as the API generates, so no id can be guessed from another.
-- Loan dates are relative to now(), so overdue loans are overdue whenever it first runs.
-- It respects the API's rules: one active loan per copy, one active loan per member
-- and book, at most 3 per member, a due date 14 days after the loan date, and
-- no loan made while its member had an overdue one.
-- Pride and Prejudice has three copies; two are on loan and one is free.

BEGIN;

INSERT INTO books (id, isbn, title, author, published_year) VALUES
  ('c7fa6690-7177-4e03-b3df-878eaf3638a9', '978-0-00-000001-0', 'Pan Tadeusz', 'Adam Mickiewicz', 1834),
  ('4fff3092-c675-48ab-ab4c-dc2edd1be2fc', '978-0-00-000002-0', 'Lalka', 'Bolesław Prus', 1890),
  ('857eb2b9-bf19-4b25-a926-c97a90c4e6c9', '978-0-00-000003-0', 'Quo Vadis', 'Henryk Sienkiewicz', 1896),
  ('c1c4ff5f-abc8-49f2-83da-31d3b874421b', '978-0-00-000004-0', 'Chłopi', 'Władysław Reymont', 1904),
  ('81ba428a-7521-4c0c-968f-607060ffd393', '978-0-00-000005-0', 'Pride and Prejudice', 'Jane Austen', 1813),
  ('c8744546-7a1d-4048-a7a9-aec0d433905a', '978-0-00-000006-0', 'Frankenstein', 'Mary Shelley', 1818),
  ('a844986f-b6cd-4f2d-8d3f-d62d295d3a1a', '978-0-00-000007-0', 'Moby-Dick', 'Herman Melville', 1851),
  ('43e382d2-6227-4304-ae39-4c8a2ab11a8f', '978-0-00-000008-0', 'The Time Machine', 'H. G. Wells', 1895)
ON CONFLICT (id) DO NOTHING;

INSERT INTO members (id, name, email) VALUES
  ('377b17e7-865f-44dd-93bd-5c246a1e2084', 'Anna Nowak', 'anna.nowak@example.com'),
  ('b17d4119-52ff-456c-a56d-b8505c5897f5', 'Jan Kowalski', 'jan.kowalski@example.com'),
  ('21ac866a-3069-4bee-9f09-5a831fc32c72', 'Maria Wiśniewska', 'maria.wisniewska@example.com'),
  ('daa7a2af-2c08-49fb-8b6f-02d546102123', 'Piotr Zieliński', 'piotr.zielinski@example.com'),
  -- Same name as the first Anna, no loans: only the card number tells them apart
  ('a546ad94-c8ef-4942-8d4c-bf39fd90a8b2', 'Anna Nowak', 'anna.nowak2@example.com')
ON CONFLICT (id) DO NOTHING;

-- The first copy of every book that has none. Inventory numbers come from the database.
INSERT INTO copies (book_id)
SELECT b.id FROM books b
WHERE NOT EXISTS (SELECT 1 FROM copies c WHERE c.book_id = b.id)
ORDER BY b.title;

-- Two more copies of Pride and Prejudice, added after its first copy
-- so they have higher inventory numbers.
INSERT INTO copies (id, book_id) VALUES
  ('669b5bd0-d446-41ed-8dfe-e1f66cd536a7', '81ba428a-7521-4c0c-968f-607060ffd393'),
  ('14c0a7e1-4e78-4e35-9aa3-f9e5de2c6d3a', '81ba428a-7521-4c0c-968f-607060ffd393')
ON CONFLICT (id) DO NOTHING;

-- (id, book, member, days ago it was loaned, days ago it was returned or null, copy or null)
-- A loan without a copy is for the first copy of its book, the one with the lowest inventory number.
INSERT INTO loans (id, book_id, copy_id, member_id, loaned_at, due_at, returned_at)
SELECT
  l.id::uuid,
  l.book_id::uuid,
  COALESCE(
    l.copy_id::uuid,
    (SELECT c.id FROM copies c WHERE c.book_id = l.book_id::uuid
       ORDER BY c.inventory_number LIMIT 1)
  ),
  l.member_id::uuid,
  now() - make_interval(days => l.loaned_days_ago),
  now() - make_interval(days => l.loaned_days_ago) + interval '14 days',
  CASE WHEN l.returned_days_ago IS NULL THEN NULL
       ELSE now() - make_interval(days => l.returned_days_ago) END
FROM (VALUES
  -- Anna: two overdue loans and one returned
  ('e0d83e00-24b4-426c-abdb-5d9a5dad443e', 'c7fa6690-7177-4e03-b3df-878eaf3638a9', '377b17e7-865f-44dd-93bd-5c246a1e2084', 30, NULL, NULL),
  ('342d0cba-ac3c-4e45-8c9d-7f89d243a234', '81ba428a-7521-4c0c-968f-607060ffd393', '377b17e7-865f-44dd-93bd-5c246a1e2084', 20, NULL, NULL),
  ('0ada06aa-7a12-462a-80da-0bf709fedb1d', '857eb2b9-bf19-4b25-a926-c97a90c4e6c9', '377b17e7-865f-44dd-93bd-5c246a1e2084', 60, 50, NULL),
  -- Jan: one overdue loan and one current
  ('58eba21a-c9bb-4ef4-98a5-a1dd272f1b8a', '4fff3092-c675-48ab-ab4c-dc2edd1be2fc', 'b17d4119-52ff-456c-a56d-b8505c5897f5', 16, NULL, NULL),
  ('552e7e10-d9f2-47a9-956c-08f5a995e907', 'c8744546-7a1d-4048-a7a9-aec0d433905a', 'b17d4119-52ff-456c-a56d-b8505c5897f5', 3, NULL, NULL),
  -- Maria: two current loans, the second on an extra copy of Pride and Prejudice, and two returned
  ('2ae89389-7729-4107-aed5-3bcd0ac76028', 'a844986f-b6cd-4f2d-8d3f-d62d295d3a1a', '21ac866a-3069-4bee-9f09-5a831fc32c72', 5, NULL, NULL),
  ('c08215d9-293d-4c26-b060-5744a085011f', '81ba428a-7521-4c0c-968f-607060ffd393', '21ac866a-3069-4bee-9f09-5a831fc32c72', 2, NULL, '669b5bd0-d446-41ed-8dfe-e1f66cd536a7'),
  ('e9663909-125a-47b9-a2e4-b7ac440dd25c', '857eb2b9-bf19-4b25-a926-c97a90c4e6c9', '21ac866a-3069-4bee-9f09-5a831fc32c72', 40, 30, NULL),
  ('13c01952-0366-40fc-a4e8-a884ec2ac70e', 'c1c4ff5f-abc8-49f2-83da-31d3b874421b', '21ac866a-3069-4bee-9f09-5a831fc32c72', 25, 15, NULL)
  -- Piotr has no loans; Chłopi and The Time Machine are not on loan, and a third
  -- copy of Pride and Prejudice (14c0a7e1-…) is free
) AS l(id, book_id, member_id, loaned_days_ago, returned_days_ago, copy_id)
ON CONFLICT (id) DO NOTHING;

COMMIT;
