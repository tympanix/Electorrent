export interface ParsedServerAddressInput {
    hostname: string
    protocol?: string
    port?: number
    hasExplicitProtocol: boolean
    hasExplicitPort: boolean
}

export interface SanitizableServerAddress {
    ip: string
    proto: string
    port: number
}

const SUPPORTED_PROTOCOLS = new Set(["http", "https"])

// URL.port is empty when the port equals the scheme default (e.g. "https://host:443"),
// so read an explicitly typed port from the authority of the raw input instead.
function explicitDefaultPort(address: string, schemePrefix = ""): number | undefined {
    const authority = address.slice(schemePrefix.length).split(/[/?#\\]/, 1)[0]
    const hostAndPort = authority.slice(authority.lastIndexOf("@") + 1)
    const portText = /^(?:\[[^\]]*\]|[^:]*):(\d+)$/.exec(hostAndPort)?.[1]
    return portText ? Number(portText) : undefined
}

export function parseServerAddressInput(input: unknown, fallbackProtocol = "http"): ParsedServerAddressInput {
    const address = String(input || "").trim()
    const baseProtocol = String(fallbackProtocol || "http").replace(/:$/, "")
    const protocolMatch = address.match(/^([a-z][a-z\d+.-]*):\/\//i)

    try {
        const parsed = new URL(protocolMatch ? address : `${baseProtocol}://${address}`)
        const parsedProtocol = parsed.protocol.replace(/:$/, "").toLowerCase()
        const protocol = protocolMatch && SUPPORTED_PROTOCOLS.has(parsedProtocol) ? parsedProtocol : undefined
        const port = parsed.port ? Number(parsed.port) : explicitDefaultPort(address, protocolMatch?.[0])

        return {
            hostname: parsed.hostname.replace(/^\[|\]$/g, ""),
            protocol,
            port,
            hasExplicitProtocol: !!protocol,
            hasExplicitPort: port !== undefined,
        }
    } catch (_err) {
        return {
            hostname: protocolMatch ? address.replace(protocolMatch[0], "") : address.replace(/^\[|\]$/g, ""),
            protocol: undefined,
            port: undefined,
            hasExplicitProtocol: false,
            hasExplicitPort: false,
        }
    }
}

export function sanitizeServerAddress<T extends SanitizableServerAddress>(server: T): T {
    const parsed = parseServerAddressInput(server.ip, server.proto)

    return {
        ...server,
        ip: parsed.hostname,
        proto: parsed.protocol || server.proto,
        port: parsed.port || server.port,
    }
}
