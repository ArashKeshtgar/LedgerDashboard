// Who is asking, and what that lets them choose.

// Every signed-in request is the owner until multi-user lands; then this
// reads the user's role from the session.
export function roleOf(req) {
  return "owner";
}

// The model a request asks for (owner) or gets (guest); 400 on an unknown id.
export function requestedModel(gateway, req, kind) {
  return gateway.modelFor(kind, { role: roleOf(req), requested: req.body?.model });
}
