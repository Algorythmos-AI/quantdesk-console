/**
 * The stream's cursor, as the api writes an event's id: the last order event's number and the last snapshot's. One
 * pattern for everyone who reads it: the relay, which writes the browser's copy from the two numbers; the route, which
 * passes a reconnect's `Last-Event-ID` on; and the browser's store, which follows the numbers. Fifteen digits at most,
 * so each is a whole number a browser holds exactly.
 */
export const CURSOR = /^o(\d{1,15});s(\d{1,15})$/;
