// Open Backup UI v1.5.0
export type PasswordKind = 'encryption' | 'credential'
export const isPasswordFinding = (type?:string|null) => type === 'PasswordsRotation' ||
  type === 'CredentialsPasswordsComplexityRules' || type === 'EncryptionPasswordsComplexityRules'
export type PasswordChoice = {id:string;kind:PasswordKind;name:string;modified:string|null}
export type PasswordReview = {ticket:string;choices:PasswordChoice[]}
