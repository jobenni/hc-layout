// Why a host could not answer, in words the person can act on.

export class ForgeProblem extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

export const unsupported = (message) => new ForgeProblem("unsupported", message);

export const problemOf = (error, { projects, repository }) => ({ reason: error instanceof ForgeProblem ? error.reason : "failed", message: error.message, projects, repository });
