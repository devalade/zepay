# One call to sell, one call to know who paid

A merchant's app needs two things from Zepay: send this user to pay for this product, and later ask what this user has paid for. Before this, the first took two calls and gave no way back to the app, and the second was not possible: the merchant had to store every webhook and rebuild the answer.

`POST /v1/checkouts` takes a product, the merchant's own ID for the user, their email and a return address, and answers with one URL. The payment it leads to does not exist until the shopper presses Pay (docs/FLOWS.md 3.1), so the checkout is its own record. The payment page reads the user and the return address from that record, never from the page's address, so a shopper cannot buy as somebody else or be sent to a site the merchant did not choose.

`GET /v1/access/{userId}` answers with the products that user can use now. A one-time purchase counts once it is fully paid and until it is fully refunded. A subscription counts until the end of the period paid for, and through the grace period after a missed renewal. Test payments never give access to a live key.

We chose the merchant's own user ID over a Zepay customer record. A customer record would have to be created, matched and kept in step with the merchant's users, and Polar, Creem and Dodo Payments all make developers do that work. The cost is that Zepay cannot merge two user IDs that are the same person.

Webhooks stay for work that has to happen once, such as shipping an order. They are no longer needed to know who has access.
