const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:']

// Only web and mail links may be handed to the OS. shell.openExternal with
// file:, smb: or custom protocol URLs can launch local programs.
export function isExternalUrl(url: unknown): url is string {
    if (typeof url !== 'string') {
        return false
    }
    try {
        return EXTERNAL_PROTOCOLS.includes(new URL(url).protocol)
    } catch {
        return false
    }
}
