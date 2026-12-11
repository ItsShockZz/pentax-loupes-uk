// Words that must never be published: a private mailbox domain, and a name and
// a street that belong to private people. This repository is public, so the
// words are kept base64-encoded here: the file does not itself carry them.
const ENCODED = ["aGV5ZGFyaQ==", "cHV5YW4=", "YWJiZXlmaWVsZHM=", "cGFyaGFt"];

export const PRIVATE_WORDS = ENCODED.map((b) => Buffer.from(b, "base64").toString("utf8"));

/** Matches a personal Gmail address or any of the private words, in any case. */
export const PRIVATE_RE = new RegExp(`[a-z0-9._%+-]+@gmail\\.com|${PRIVATE_WORDS.join("|")}`, "i");
