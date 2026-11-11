// Emit only fixed classifications and validated version/commit strings, never
// arbitrary environment values, tokens, emails, URLs or the entire environment.
export function protectionConfirmationState(value) {
  if (value === undefined) return 'missing';
  if (value === '') return 'empty';
  return value === 'true' ? 'confirmed' : 'invalid';
}

export function previewBuildDiagnostics(environment, actualNode, requiredNode) {
  const version = value => typeof value === 'string' && /^v?\d+\.\d+\.\d+$/.test(value) ? value.replace(/^v/, '') : 'unknown';
  const required = version(requiredNode);
  return {
    event: 'cloudflare-preview-preflight',
    node: version(actualNode),
    requiredNode: required,
    nodeOverride: environment.NODE_VERSION === undefined ? 'missing' : (required !== 'unknown' && environment.NODE_VERSION === required ? 'matches-repository' : 'different'),
    protectionConfirmation: protectionConfirmationState(environment.CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED),
    pagesBuild: environment.CF_PAGES === '1',
    environment: ['production', 'preview'].includes(environment.PAGES_ENVIRONMENT) ? environment.PAGES_ENVIRONMENT : 'unknown',
    branch: environment.CF_PAGES_BRANCH === undefined ? 'missing' : (environment.CF_PAGES_BRANCH === 'develop' ? 'develop' : (environment.CF_PAGES_BRANCH.startsWith('collab/') ? 'collaboration' : 'other')),
    commit: typeof environment.CF_PAGES_COMMIT_SHA === 'string' && /^[a-f0-9]{40}$/.test(environment.CF_PAGES_COMMIT_SHA) ? environment.CF_PAGES_COMMIT_SHA : 'unknown',
  };
}
