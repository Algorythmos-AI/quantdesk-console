/** Why a read failed, in words for a person, never a status code alone. */
export function failureWords(r: { ok?: false; reason: string }): string {
  switch (r.reason) {
    case "not_found":
      return "The api has nothing for this yet.";
    case "scope":
      return "This key may not read it.";
    case "auth":
      return "The api refused the console's key.";
    case "no_key":
    case "no_url":
      return "The console is not configured to reach the api.";
    case "invalid":
      return "The api's answer did not fit its contract, so it is not shown.";
    default:
      return "The api could not be reached.";
  }
}
