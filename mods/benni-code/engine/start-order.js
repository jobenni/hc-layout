// The right to start a Claude, taken back by a stop or a deletion while the start still waits for its folder,
// for the last Claude to leave or for a file.

export class StartRevoked extends Error {
  constructor() {
    super("Ce thread a été arrêté avant que Claude ne lise ce message");
  }
}

/** The folder waits for the person's trust: the message stays, and goes once they gave it. */
export class TrustAwaited extends StartRevoked {
  constructor() {
    super();
    this.message = "Rien n'est lancé : dis d'abord dans ce thread si tu fais confiance à son dossier";
  }
}

/** The person said no. Only what is said anew asks again, or what this app says by itself would ask for ever. */
export class TrustRefused extends Error {
  constructor() {
    super("Tu n'as pas fait confiance à ce dossier : rien n'y est lancé");
  }
}

/** Taken back from a Claude that goes on: it would ignore the same id said again, and still acknowledge it. */
export class Withdrawn extends StartRevoked {}

export class StartOrder {
  constructor() {
    this.isRevoked = false;
    this.revoked = new Promise((_resolve, reject) => { this.reject = reject; });
    this.revoked.catch(() => {});
  }

  revoke() {
    this.isRevoked = true;
    this.reject(new StartRevoked());
  }

  check() {
    if (this.isRevoked) throw new StartRevoked();
  }

  async unlessRevoked(step) {
    const value = await Promise.race([this.revoked, step]);
    this.check();
    return value;
  }
}
