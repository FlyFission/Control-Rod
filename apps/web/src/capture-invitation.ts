// Imported first by main.tsx, so the invitation leaves the address before the router reads it.
import { captureInvitation } from "./lib/invitation.js";
import { captureSignInLink } from "./lib/sign-in-link.js";

captureInvitation();
captureSignInLink();
