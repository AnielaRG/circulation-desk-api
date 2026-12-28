# Error codes

Every `400`, `404` and `409` the API returns has a stable `errorCode` and a
`details` object, so a client can build its own message in any language. The
English `message` stays as it was and is meant for people and for programs that
pass it on as text, such as the MCP server. Do not parse it.

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Member already has 3 active loans",
  "errorCode": "loan_limit_reached",
  "details": { "limit": 3 }
}
```

- `details` is `{}` when a code has no data.
- A code never changes its status. New codes can be added, so a client should
  have a fallback for a code it does not know.
- A `500` has no code and is not described here.
- Codes and rules live in one table, `ERRORS` in `src/common/errors.ts`, and in
  `VALIDATION_RULES` in `src/common/validation-errors.ts`. A test fails when one
  of them is missing from this page.

## 404 Not found

| Code               | `details`      | When                                                                 |
| ------------------ | -------------- | -------------------------------------------------------------------- |
| `book_not_found`   | `{ bookId }`   | The book does not exist, in a path or in the body of `POST /loans`   |
| `member_not_found` | `{ memberId }` | The member does not exist, in a path or in the body of `POST /loans` |
| `loan_not_found`   | `{ loanId }`   | The loan does not exist                                              |
| `route_not_found`  | `{}`           | No route has this method and path                                    |

## 409 Conflict

| Code                      | `details`   | When                                                                  |
| ------------------------- | ----------- | --------------------------------------------------------------------- |
| `isbn_taken`              | `{ isbn }`  | Another book has this ISBN (`POST /books`, `PATCH /books/:id`)        |
| `email_taken`             | `{ email }` | Another member has this email                                         |
| `book_has_loans`          | `{}`        | The book has loan history, so it cannot be deleted                    |
| `member_has_book`         | `{}`        | The member already holds a copy of this book                          |
| `member_has_overdue_loan` | `{}`        | The member has an overdue loan and cannot borrow until it is returned |
| `no_free_copy`            | `{}`        | Every copy of the book is on loan                                     |
| `loan_limit_reached`      | `{ limit }` | The member already has `limit` active loans                           |
| `loan_already_returned`   | `{}`        | The loan was returned before                                          |

When a borrow breaks more than one rule, the code is the first of these:
`member_has_book`, `member_has_overdue_loan`, `no_free_copy`,
`loan_limit_reached`.

## 400 Bad request

| Code                | `details`           | When                                                             |
| ------------------- | ------------------- | ---------------------------------------------------------------- |
| `malformed_request` | `{}`                | The body is not valid JSON, or the address cannot be decoded     |
| `validation_failed` | `{ fields: [...] }` | A body, a query parameter or an id in a path breaks a rule below |

`fields` has one entry for each rule a value breaks, for example
`{ "field": "title", "rule": "too_long", "max": 300 }`. `field` is the name of
the property, of the query parameter or of the path parameter (`id`). When the
body is not an object, such as `[]`, `field` is `"body"` and the rule is
`wrong_type`. The `message` of a `validation_failed` is a list
of English sentences, one for each broken rule, or a single sentence (a string,
not a list) for an id in a path.

### Validation rules

| Rule             | Extra data | A value breaks it when                                                  |
| ---------------- | ---------- | ----------------------------------------------------------------------- |
| `required`       |            | It is missing, `null` or, where it must not be empty, an empty text     |
| `wrong_type`     |            | It is not the type the field takes, or a number is not a whole number   |
| `invalid_format` |            | It has the right type but not the right form: an email, a UUID, an ISBN |
| `too_short`      | `min`      | A text has fewer than `min` characters                                  |
| `too_long`       | `max`      | A text has more than `max` characters                                   |
| `too_small`      | `min`      | A number is less than `min`                                             |
| `too_large`      | `max`      | A number is greater than `max`                                          |
| `not_allowed`    | `allowed`  | It is not one of the values in `allowed`                                |
| `unknown_field`  |            | The field does not exist: the API does not take unknown fields          |

- A missing value reports only `required`, and a value of the wrong type only
  `wrong_type`, so one field never reports both.
- An empty text is `required` only for a field that must not be empty. An
  empty search is `too_short`.
- The limits (`min`, `max`, `allowed`) come from the same constants that
  validate the request, so they cannot differ from what the API accepts.
