// Imported first by main.tsx, so the invitation leaves the address before the router reads it.
import { captureInvitation } from "./lib/invitation.js";
import { captureSetupLink } from "./lib/setup-code.js";
import { captureSignInLink } from "./lib/sign-in-link.js";

captureSetupLink();
captureInvitation();
captureSignInLink();
