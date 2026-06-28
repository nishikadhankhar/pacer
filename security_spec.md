# Security Specification for Pacer Firestore Rules

## 1. Data Invariants
- **Identity Privacy**: All task documents (`/users/{userId}/tasks/{taskId}`) and user state documents (`/users/{userId}/state/current`) are accessible only by the authenticated user whose `uid` matches the `{userId}` in the path.
- **Identity Integrity**: For any write operation, `incoming().userId` must match `request.auth.uid`.
- **Schema Validation**: Task payloads must include all required fields with correct types (e.g. `estimatedMinutes` must be a number, `status` must be either `'pending'` or `'done'`).
- **Immutability**: `createdAt` and `userId` cannot be altered once a task is created.
- **Temporal Integrity**: `createdAt` on creation and `updatedAt` on user state updates must match `request.time`.

## 2. The "Dirty Dozen" Payloads (Exploit Attempts)
1. **Unauthenticated Read**: Attempt to read any task document without authentication.
2. **Cross-User Snooping**: Authenticated user `user-A` attempts to read user `user-B`'s tasks.
3. **Cross-User Writing**: Authenticated user `user-A` attempts to write a task under `/users/user-B/tasks/task-1`.
4. **Identity Spoofing**: Authenticated user `user-A` attempts to create a task under `/users/user-A/tasks/task-1` but sets `userId` to `user-B`.
5. **Ghost Field Injection (Shadow Update)**: Attempting to insert an unauthorized system field `isAdmin: true` into a task.
6. **Status Value Poisoning**: Attempting to set `status` to `invalid_status`.
7. **Priority Value Poisoning**: Attempting to set `priority` to `critical_high`.
8. **Invalid Field Type**: Attempting to set `estimatedMinutes` as a string `"30"` instead of a number.
9. **Creation Timestamp Spoofing**: Sending a client-side timestamp for `createdAt` instead of `request.time`.
10. **ID Poisoning / Denial of Wallet**: Trying to inject a 10KB string as a task ID.
11. **Negative Effort Attack**: Creating a task with `estimatedMinutes = -5`.
12. **State Shortcutting**: Modifying `createdAt` during a task update.

## 3. Test Runner Definition
The following payloads will be strictly rejected with `PERMISSION_DENIED` by our `firestore.rules`.
