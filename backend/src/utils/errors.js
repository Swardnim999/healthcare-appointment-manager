export class AppError extends Error {
  constructor(message, statusCode = 500, code = "INTERNAL_SERVER_ERROR", details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message = "Validation failed", details = null) {
    super(message, 400, "VALIDATION_FAILED", details);
  }
}

export class AuthenticationError extends AppError {
  constructor(message = "Authentication required", details = null) {
    super(message, 401, "UNAUTHENTICATED", details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied by authorization policy", details = null) {
    super(message, 403, "FORBIDDEN", details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Requested resource was not found", details = null) {
    super(message, 404, "NOT_FOUND", details);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource conflict or concurrent state change", details = null) {
    super(message, 409, "RESOURCE_CONFLICT", details);
  }
}

export class DatabaseUnavailableError extends AppError {
  constructor(message = "Database service is temporarily unavailable", details = null) {
    super(message, 503, "DATABASE_UNAVAILABLE", details);
  }
}
