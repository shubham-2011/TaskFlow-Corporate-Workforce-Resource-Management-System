# Frigga Cloud MERN Assessment - Email Analysis

## Assessment objective

Build and submit a small, functional, complete application using the MERN stack:

- MongoDB
- Express.js
- React.js
- Node.js

The final result must demonstrate:

1. A clearly identified practical problem.
2. A complete set of core features and user workflows.
3. A functional React frontend.
4. Node.js and Express REST APIs.
5. MongoDB persistence.
6. Input validation and error handling.
7. Usable application behavior.
8. A maintainable code structure.

The idea is open-ended. Evaluation depends more on engineering approach and implementation quality than on the project's popularity or domain.

## Mandatory deliverables

### Public GitHub repository

The repository must contain the complete MERN source code and a README including:

- Project name and description
- Features and functionality
- Technologies used
- Application architecture
- Setup and installation instructions
- Commands to run the application
- Screenshots or a short demonstration
- Code0 usage
- 3-5 specific Code0 development activities

### Code0 usage

Code0 VS Code Extension must be used during development:

https://marketplace.visualstudio.com/items?itemName=frigga.code0

For 3-5 real activities, document:

- The problem encountered
- What was asked of Code0
- What suggestions were received
- What was independently verified
- The final outcome

Activities must be genuine. Do not claim Code0 involvement for work that was not actually performed.

Code0 is most defensible if used for:

- Project and code structure understanding
- Component or API implementation
- Mongoose schema review
- Database integration
- Debugging
- Refactoring
- Test generation

### Submission

Send the public GitHub repository link and any demonstration link through the indicated email or submission channel.

The submission deadline is within 72 hours of receiving the email.

## Evaluation weights

| Criterion | Weight | Implication |
| --- | ---: | --- |
| Technical skills and implementation | 25% | Full-stack data flow and working MERN integration are essential |
| Code quality and maintainability | 20% | Use clear structure, naming, conventions, separation, and reusable components |
| Problem-solving | 15% | Implement meaningful workflows, ownership, validation, and edge-case handling |
| AI tool usage | 15% | Demonstrate genuine Code0 use with traceable activities |
| Application functionality and testing | 10% | Test major workflows and report known limitations |
| GitHub repository and documentation | 10% | The README and repository must be complete and professional |
| Independent understanding | 5% | Be able to explain and defend every implemented part |

## Development requirements

### Application development

- Explain the problem before showing implementation details.
- Define the main user journeys.
- Implement create, read, update, and delete behavior where appropriate.
- Integrate MongoDB with Mongoose or another appropriate driver.
- Use React for a usable, responsive interface.
- Add frontend and backend validation.
- Return consistent API errors.
- Protect private resources and data.

### Code quality

- Separate configuration, routes, middleware, controllers, services, and models.
- Keep components small and reusable.
- Avoid duplicated business logic.
- Use environment variables for secrets.
- Include an `.env.example`.
- Use predictable API and HTTP status conventions.
- Keep commits and repository structure clean.

### Testing and debugging

- Test registration and login.
- Test protected API access.
- Test every major create, read, update, and delete workflow.
- Test invalid inputs and unauthorised operations.
- Verify database persistence.
- Record known limitations rather than hiding them.

## Independent understanding requirement

AI-generated code does not replace understanding. For every major component, be prepared to explain:

- Why the component exists
- How data moves through the system
- Which model or API owns the behavior
- How authentication and authorization work
- How validation and errors are handled
- Why a library or pattern was used
- How failures and edge cases behave

## Priority order

The safest implementation order is:

1. Working MERN foundation and MongoDB connection
2. Authentication and data ownership
3. Core CRUD workflows
4. React pages and API integration
5. Search, filters, validation, and dashboard behavior
6. Testing and bug fixing
7. Code0 activity notes
8. README, screenshots, and deployment or demo

Do not spend the 72 hours on optional architecture or infrastructure that weakens core delivery.

## Proposed request and data architecture

```mermaid
flowchart TD
    UI[React Frontend] --> API[Express API]
    API --> AUTH[JWT Authentication Middleware]
    AUTH --> CTRL[Task Controller]
    CTRL --> VALIDATE[Request Validation]
    VALIDATE --> SERVICE[Task Business Logic]
    SERVICE --> DB[(MongoDB)]
    DB --> TASKS[Tasks]
    DB --> ACTIVITY[Activity Logs]
    SERVICE --> CONCURRENCY[Optimistic Concurrency Check]
    CONCURRENCY -->|Version matches| DB
    CONCURRENCY -->|Stale version| CONFLICT[HTTP 409 Conflict]
    CONFLICT --> UI
```

### Request flow

1. The React frontend sends a task request to the Express API.
2. JWT middleware authenticates the user before protected controller actions.
3. The task controller validates the request and delegates domain behavior to the business logic layer.
4. The service verifies task ownership and applies updates using an expected version.
5. MongoDB performs the version match and update atomically. A stale version returns HTTP 409 instead of overwriting newer task data.
6. Successful changes can write an activity record associated with the task and acting user.

Validation belongs before database writes; it is not an independent database peer. Optimistic concurrency is enforced as part of the conditional MongoDB update. If task updates and activity writes must succeed or fail together, use a MongoDB transaction when the deployment supports it; otherwise document the consistency limitation.

## Key risks

- **Feature bloat:** An overly complex project may remain incomplete.
- **Weak security:** Secrets, unauthenticated routes, and unverified ownership must be avoided.
- **Unverifiable AI usage:** Code0 activity claims must be truthful and specific.
- **Poor README:** The repository can be technically good but lose documentation points.
- **Code without understanding:** The application must remain explainable and verifiable.
- **Missing deadline:** The public repository and demo link must be prepared before 72 hours expire.

## Practical submission standard

The minimum strong submission should include:

- A deployable or locally runnable full-stack application
- Clear core user workflows
- Secure authentication and authorization
- MongoDB-backed CRUD operations
- API and frontend validation
- Basic tests or reproducible workflow testing
- A complete README
- Screenshots or a demonstration
- 3-5 honest Code0 development activities
- Known limitations explicitly documented
