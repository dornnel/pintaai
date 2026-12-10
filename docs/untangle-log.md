# Untangle decision log

Branch `refactor/untangle` (on top of `fix/chat-flow-submission`).
Baseline: `tsc -b` ok, build ok, 89 tests passing, lint 77 errors and 10 warnings.

## 1. Delete dead files (done)

- Nothing imports them: `pages/painter/PainterPortal.tsx`, `pages/customer/CustomerArea.tsx`, `pages/PainterJoinPage.tsx`, `components/chat/ChatInput.tsx`, `components/mobile/MobileHeader.tsx`, `components/ColorVisualizerFAB.tsx`, `hooks/useMobile.ts`.
- Also unimported, but may be features not wired yet (owner decides): `components/payment/PaymentInChat.tsx`, `components/scheduling/AppointmentEmbed.tsx`, `components/CPFGate.tsx`, `hooks/useCMSBlocks.ts`.

## 2. Delete dead exports (done)

- `lib/constants.ts`: `NEIGHBORHOODS`, `PROPERTY_TYPES`, `SERVICE_TYPES`, `WALL_CONDITIONS`, `AGENT_INTRO` (the chat flow comes from the database).
- `lib/types.ts`: `ProductCombo`, `BudgetAiAdjustment`, `AgentKnowledgeEntry`.
- `hooks/chatFlow.ts`: `CHIP_TO_SERVICE`. `lib/audit.ts`: `notifyAdmin`. `lib/tracking.ts`: `getStoredTracking`, `clearTracking`. `components/CookieBanner.tsx`: `getCookieConsent`.

## 3. One e-mail sender in `supabase/functions/_shared` (done)

- `notify-painter`, `notify-proposal`, `send-admin-notification`, `send-notification-email` each call Brevo/Resend on their own, with different fallback behavior.

## 4. Shared CORS and caller identity (done; JSON response helper and the older token lookups pending)

- 21 functions declare their own CORS headers.
- 8 functions repeat the token-to-user lookup.

## 5. One budget engine (done; also fixed the options that never matched)

- `src/lib/budgetEngine.ts` and `supabase/functions/_shared/budgetEngine.ts` are diverging copies.

## 6. Split the largest screens by feature (pending)

- `pages/painter/LeadView.tsx` (1283), `pages/LandingPage.tsx` (1147), `pages/admin/LeadDetailPage.tsx` (1086), `pages/customer/CustomerPedidos.tsx` (999), `pages/admin/UsersPage.tsx` (990), `hooks/useChat.ts` (942).

## Still to survey

- Special cases, swallowed errors and database access scattered across pages.
