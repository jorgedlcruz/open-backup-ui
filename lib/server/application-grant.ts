// Open Backup UI v1.5.0
/** RFC 6749 requires form-encoding each credential before constructing HTTP Basic. */
export function applicationGrant(clientId: string, secret: string) {
    const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2)
    const basic = Buffer.from(encode(clientId) + ':' + encode(secret), 'utf8').toString('base64')
    return {
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'x-api-version': '1.3-rev3', Authorization: 'Basic ' + basic },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
    }
}
