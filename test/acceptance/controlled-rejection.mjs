/** Exact machine rejection protocol; human message wording is not an acceptance contract. */
export function matchesControlledRejection(result, code) {
  if (
    !result ||
    result.status !== 1 ||
    result.signal != null ||
    result.error ||
    result.timedOut ||
    result.stderr !== '' ||
    typeof result.stdout !== 'string' ||
    typeof code !== 'string' ||
    !code
  )
    return false;
  try {
    const data = JSON.parse(result.stdout);
    return (
      data !== null &&
      !Array.isArray(data) &&
      typeof data === 'object' &&
      data.code === code &&
      typeof data.message === 'string' &&
      data.message.length > 0 &&
      Object.keys(data).sort().join(',') === 'code,message'
    );
  } catch {
    return false;
  }
}
