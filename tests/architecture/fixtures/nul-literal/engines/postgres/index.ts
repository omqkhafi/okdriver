// A backslash and a digit, a regular expression and a comment \0 are not a protocol string.
export const fine = ["\\0", "\x01", /\0/];
export const startup = (user: string, database: string): string[] => [
  `user\0${user}`,
  ["user", user].join("\0"),
  "user\x00" + user,
  "user\u0000" + database,
  "user\u{0}" + database,
  user + String.fromCharCode(0),
];
