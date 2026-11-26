---
name: convex-audit-log
description: A comprehensive audit logging component for Convex that helps you track user actions, API calls, and system events with built-in compliance features.
 Use this skill whenever working with Convex Audit Log or related Convex component functionality.
---

# Convex Audit Log

## Instructions

The Convex Audit Log component provides comprehensive event tracking and change logging for Convex applications with built-in compliance features. It automatically captures who, what, when, and where for any action, tracks before/after states with diff generation, and includes PII redaction capabilities. The component offers flexible querying, real-time monitoring, anomaly detection, and pre-built React hooks for common audit log UI patterns.

### Installation

```bash
npm install convex-audit-log
```

## Use cases

- **Track user actions and system changes** for regulatory compliance (SOC 2, GDPR, HIPAA) by logging authentication events, profile updates, and data modifications with automatic before/after state capture
- **Monitor security incidents** by detecting failed login attempts, unauthorized access patterns, and suspicious activity with configurable thresholds and real-time alerts
- **Debug production issues** by maintaining a searchable history of API calls, database changes, and system events with severity levels and metadata filtering
- **Generate compliance reports** for auditors by exporting filtered audit logs as CSV or JSON with customizable retention policies and automatic cleanup
- **Build admin dashboards** with real-time event monitoring using pre-built React hooks for displaying document history, user activity, and system statistics

## How it works

The component integrates into your Convex app through `convex.config.ts` and provides an `AuditLog` class that wraps the component API. You create an audit log client in your backend functions and call methods like `log()` for single events, `logChange()` for before/after tracking with automatic diff generation, and `logBulk()` for batch operations.

Query methods include `queryByResource()` for document history, `queryByActor()` for user activity, and `search()` with advanced filtering by severity, timestamp, and tags. The component provides real-time monitoring through `watchCritical()` and analytics via `getStats()` and `detectAnomalies()` for identifying unusual event patterns.

Built-in privacy controls automatically redact PII fields specified in the configuration, while the retention system uses `cleanup()` to remove old logs based on configurable policies. React integration comes through hooks like `useAuditLogByResource()` and utility functions for formatting timestamps and styling severity levels.

## When NOT to use

- When a simpler built-in solution exists for your specific use case
- If you are not using Convex as your backend
- When the functionality provided by Convex Audit Log is not needed

## Resources

- [npm package](https://www.npmjs.com/package/convex-audit-log)
- [GitHub repository](https://github.com/robertalv/audit-log)
- [Live demo](https://audit-log-one.vercel.app/)
- [Convex Components Directory](https://www.convex.dev/components/convex-audit-log)
- [Convex documentation](https://docs.convex.dev)