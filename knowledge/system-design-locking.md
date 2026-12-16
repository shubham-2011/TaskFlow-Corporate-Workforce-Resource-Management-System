# TaskFlow Distributed Locking System

Yes! In fact, adding a **Distributed Locking System** to TaskFlow could make your project more technically interesting and demonstrate system design knowledge.

But first, let's understand where locking is actually needed.

# 1. What locking problem can we solve?

Imagine two users or two browser sessions trying to update the same task simultaneously.

Example:

- User A opens Task #101. Status = Pending.
- User B opens Task #101. Status = Pending.
- User A changes status to Completed.
- User B changes status to In Progress.

Without concurrency control, User B might overwrite User A's update.

This is called a **race condition / lost update problem**.

# 2. Three locking approaches

<box border radius="lg" padding={3} gap={3}>
  **1. Optimistic Locking**

  <badge color="success">Recommended for TaskFlow</badge>
  Allow concurrent reads, but reject stale updates using a version number.

  Example:

  ```text
  Task ID: 101
  Version: 1

  User A reads version 1
  User B reads version 1

  User A updates → Version 2
  User B updates → Rejected (409 Conflict)
  ```

  <divider color="subtle"/>
  **2. Pessimistic Locking**

  Lock the resource before allowing an update.

  ```text
  User A requests Task 101
          |
     Acquire lock
          |
     Update task
          |
     Release lock
          |
     User B can update
  ```

  Useful when conflicting operations must be serialized.

  <divider color="subtle"/>
  **3. Distributed Locking using Redis**

  When multiple backend instances access the same resource, use Redis to coordinate locks.

  ```text
  Server 1 ───┐
              |
  Server 2 ───┼── Redis Lock Manager
              |
  Server 3 ───┘
  ```

  Useful in distributed systems with multiple application instances.
</box>

# 3. How I would implement locking in TaskFlow

I recommend starting with optimistic locking using MongoDB.

Add a version field to the Task schema.

```javascript
const taskSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true
    },

    status: {
        type: String,
        enum: ["TODO", "IN_PROGRESS", "COMPLETED"],
        default: "TODO"
    },

    version: {
        type: Number,
        default: 0
    }
});
```

### Update API

```javascript
const updatedTask = await Task.findOneAndUpdate(
    {
        _id: taskId,
        user: userId,
        version: clientVersion
    },
    {
        $set: {
            status: newStatus
        },
        $inc: {
            version: 1
        }
    },
    {
        new: true,
        runValidators: true
    }
);

if (!updatedTask) {
    return res.status(409).json({
        message: "Task was modified by another request. Refresh and retry."
    });
}
```

**Why does this work?**

MongoDB performs the filter and update atomically on a single document.

Only the request matching the current version can update it. The other request receives a conflict response.

# 4. System design architecture

<AsyncImage query="distributed optimistic locking architecture MongoDB Node.js multiple API servers client requests version based concurrency control technical architecture diagram" aspectRatio="16:9" width="100%" />

The workflow:

```text
React Client
     |
     | PATCH /api/tasks/101
     | version: 1
     |
     v
Express API
     |
     v
Authentication Middleware
     |
     v
Task Controller
     |
     v
MongoDB Atomic Update
     |
     +---- Version matches
     |          |
     |       Update task
     |       Version = 2
     |          |
     |       HTTP 200
     |
     +---- Version mismatch
                |
             HTTP 409
             Conflict
```

# 5. How to make this project stand out

I would build the following engineering features:

| Feature | Engineering concept |
|---|---|
| User authentication | JWT |
| Task CRUD | REST APIs |
| Concurrent task updates | Optimistic locking |
| Duplicate task prevention | Unique constraints / idempotency |
| Activity history | Audit logging |
| Dashboard | MongoDB aggregation |
| Search | Indexing and pagination |
| Multiple backend instances | Distributed architecture concepts |

## 6. My recommendation

Don't implement Redis distributed locking just to make the project look advanced. It adds infrastructure and failure-handling complexity.

Start with optimistic locking, demonstrate the race condition with two concurrent requests, and document the solution.

This gives you an excellent interview discussion:

- What is a race condition?
- What is a lost update?
- Why do we need locking?
- Optimistic vs pessimistic locking?
- How does MongoDB guarantee atomic updates?
- Why would we use Redis distributed locks?
- What happens if a lock expires while a process is still running?

**One interesting next step:** We can design TaskFlow as a mini production-grade system, including concurrency control, idempotency, caching, API rate limiting, database indexing, and scalable architecture.

---

If you want, I can:

- Describe implementing optimistic locking
- Outline system design for concurrent updates
- Suggest adding Redis distributed locking
