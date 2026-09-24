/**
 * Custom DI token for the PaymentGateway abstraction.
 *
 * TypeScript interfaces are erased at compile time, so @Inject() needs a
 * runtime value. A Symbol guarantees uniqueness and cannot collide with a
 * string someone reuses by accident.
 */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');