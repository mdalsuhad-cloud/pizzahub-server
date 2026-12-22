# PizzaHub Server

Express 5 + MongoDB API starter. Includes public approved-menu browsing, menu creation/review endpoints, JWT role middleware, and basic order workflows.

## Run

```bash
npm install
cp .env.example .env
# Fill in MongoDB and secrets
npm run dev
```

API base URL: `http://localhost:5000/api`

## Current endpoints
- `GET /api/health`
- `GET /api/menu?search=&category=&location=&sort=price_asc|price_desc`
- `GET /api/menu/:id`
- `POST /api/menu` (vendor JWT)
- `PATCH /api/menu/:id/status` (admin JWT)
- `POST /api/orders` (customer JWT)
- `GET /api/orders/mine` (customer JWT)
- `PATCH /api/orders/:id/cancel` (customer JWT; pending only)
- `PATCH /api/orders/:id/vendor-status` (vendor JWT; pending only)

## Important before production
This is an assignment starter, not a finished production deployment. The JWT middleware expects tokens issued by your configured Better Auth/JWT integration and claims `{id, role}`. Better Auth server/client wiring, Google OAuth callbacks, secure admin provisioning, vendor ownership CRUD, ImgBB upload, Stripe Checkout + verified webhook, transaction records, user management, and full test coverage still need to be completed. Confirm the Better Auth collection naming and user ID representation in your actual setup. Add MongoDB indexes for order deduplication and query performance. Never commit `.env`.
