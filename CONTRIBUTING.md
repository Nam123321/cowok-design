# Contributing to cowok-design

Thank you for contributing to **cowok-design** and **design-craft**!

---

## Development Setup

1. Install **Rust** (`stable` with `rustfmt` & `clippy` per `rust-toolchain.toml`) and **Node.js 22+** (`.nvmrc`) with **pnpm 9+**.
2. Install dependencies:
   ```bash
   pnpm install --frozen-lockfile
   ```
3. Review [AGENTS.md](./AGENTS.md) for the Constitutional Living Spec SSOT Laws and Skill Quarantine Fence.

---

## Coding & Architecture Standards

- **Test-Driven Development (TDD):** Write failing unit/integration tests before implementing fixes or features.
- **SQLite WAL & ADR-091 Mirror:** Source-of-truth DDL migrations live in `crates/spec-registry/migrations/V*__*.sql` using `TransactionBehavior::Immediate`. Keep `prisma/schema.prisma` synchronized as a read-only DDL mirror and validate with `npx prisma validate` (never create `prisma/migrations/` or commit `*.db` files).
- **Formatting Guardian (9-Locale Parity):** Any user-facing UI text must use `useTranslation` (`t()`) and `useFormatter` (`src/hooks/useFormatter.ts`) — zero static `.toLocaleString()` calls, zero hardcoded currency symbols, and 100% key parity across all 9 locale files in `src/i18n/locales/{vi,en,zh,ja,ko,fr,es,pt,it}.json`.
- **Styling & Icons:** Use semantic CSS variables (`var(--bg-surface)`, `var(--text-primary)`) rather than Tailwind `dark:` classes, and use `<BrandIcon>` with the canonical `1.85px` monoline SVG sprite.
- **Zero Local Host Paths:** Never commit machine-specific absolute home-directory paths into source files, docs, manifests, or CI workflows.

---

## Pre-PR Verification Checklist

Before opening a Pull Request, run the clean-runner parity checks locally:

```bash
# 1. Core PR parity (lockfile, rustfmt, typecheck, clippy, cargo test, vitest, build, audit ratchet)
pnpm run preflight:pr

# 2. Validate Prisma ADR-091 mirror
npx prisma validate

# 3. Verify compile-time SuperAdmin stripping on release bundle
npm run build:release
node scripts/verify-release-no-superadmin.mjs

# 4. Assemble clean-room design-craft package & verify dual-repo packaging
npm run assemble:design-craft
npm run verify:github-packaging
```

All pull requests require green status on `ci-master-gate` before merge.
