export interface Inbox {
  readonly name: string
  readonly url: string
}

const gmail: Inbox = { name: "Gmail", url: "https://mail.google.com/" }
const outlook: Inbox = { name: "Outlook", url: "https://outlook.live.com/mail/" }
const yahoo: Inbox = { name: "Yahoo Mail", url: "https://mail.yahoo.com/" }
const icloud: Inbox = { name: "iCloud Mail", url: "https://www.icloud.com/mail/" }

const inboxes = new Map([
  ["gmail.com", gmail],
  ["googlemail.com", gmail],
  ["outlook.com", outlook],
  ["outlook.fr", outlook],
  ["hotmail.com", outlook],
  ["hotmail.fr", outlook],
  ["live.com", outlook],
  ["live.fr", outlook],
  ["yahoo.com", yahoo],
  ["yahoo.fr", yahoo],
  ["icloud.com", icloud],
  ["me.com", icloud]
])

/** Where this address reads its mail, when its ending says so. */
export const inboxOf = (email: string): Inbox | undefined => inboxes.get(email.slice(email.lastIndexOf("@") + 1).toLowerCase())
