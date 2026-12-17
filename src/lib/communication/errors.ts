/** Erreur fonctionnelle dont le message peut être montré à l'opérateur. */
export class CommUserError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}
