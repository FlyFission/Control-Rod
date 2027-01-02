import "@typespec/http";
import "@typespec/json-schema";
import "./api.tsp";

using Http;
using JsonSchema;

namespace ControlRod.Api;

/** An authenticated browser session. Writes require the existing same-origin checks. */
model ChatBrowser is ApiKeyAuth<ApiKeyLocation.cookie, "cr_session">;

/** A short-lived Chat-only grant. Never use a CLI token, daemon token or concurrent browser cookies. */
model ChatDevice is BearerAuth;

/** One-time pairing code for the exchange endpoint only. */
model ChatPairingCode is BearerAuth;

/** Private to the signed-in member of one active organization. No Code dispatch or approval. */
@route("/chat")
@useAuth(ChatBrowser | ChatDevice)
namespace Chat {
  alias Failure = {
    @statusCode _: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 500;
    @body error: ApiError;
  };

  /** With Chat disabled only this endpoint remains available, returning the disabled response. */
  @route("/capabilities")
  @get
  op capabilities(): ChatCapabilities | Failure;

  union ChatCapabilities {
    disabled: {
      enabled: false,
      `model`: "",
      challenge: false,
    },
    enabled: {
      enabled: true,
      `model`: string,
      challenger?: string,
      actor: string,
      org: string,
      /** "subscription" when at least one seat answers on a plan the owner signed in to. */
      cost: "local" | "subscription",
      challenge: boolean,

      /** This person may let assistants look into their work and repositories. */
      work?: true,

      /** Everyone at the table, the default first. Absent when only the local pair is set up. */
      @maxItems(12) seats?: ChatSeat[],
    },
  }

  /** One assistant Chat can ask. Cloud seats run the vendor's own program under the owner's sign-in. */
  model ChatSeat {
    @pattern("^[a-z][a-z0-9-]{0,39}$") id: string;

    /** What people call it, such as ChatGPT. */
    name: string;

    /** Who receives a question, such as OpenAI, or "This computer". */
    by: string;

    /** The model that answers, when the seat names one. */
    `model`?: string;

    place: "cloud" | "local";
    ready: boolean;

    /** One plain next step when the seat is not ready. */
    note?: string;

    /** The seat can search the web. */
    web: boolean;

    /** The seat can see pictures. */
    pictures?: true;

    /** How much attached text the seat reads in one question, in bytes, when that is less than Chat allows. */
    room?: int32;
  }

  /** Something Chat can look into: the owner's work in Control Rod, or one git repository in their Repo folders. */
  model ChatPlace {
    @pattern("^(work|repo-[0-9a-f]{24})$") id: string;
    name: string;
    kind: "work" | "repo";
  }

  /** What the owner of this computer can pick. Empty for anyone else. */
  @route("/places")
  @get
  op places():
    | {
        @maxItems(201) places: ChatPlace[];
      }
    | Failure;

  /** One line of status, in words already recorded. */
  model ChatStatusItem {
    title: string;
    detail: string;
    at?: string;

    /** The card it belongs to. */
    card?: string;
    run?: string;
  }

  model ChatPull {
    repo: string;
    number: int32;
    title: string;
    url: string;
    draft: boolean;
    checks: "failing" | "running" | "passing" | "none";

    /** GitHub's review decision, empty when there is none. */
    review: string;
    branch: string;
    updated: string;
  }

  model ChatStatus {
    readAt: string;
    needsYou: ChatStatusItem[];
    running: ChatStatusItem[];

    /** Agent runs that ended in the last 24 hours, newest first. */
    @maxItems(40) finished: ChatStatusItem[];

    /** Open pull requests of the repositories used last. */
    pulls: ChatPull[];

    /** Repositories whose pull requests were read. */
    read: string[];

    /** Repositories whose pull requests could not be read just now. */
    unread: string[];
  }

  /** What is running, what is done and what needs the owner, from recorded facts. No assistant is asked. */
  @route("/status")
  @get
  op status(): ChatStatus | Failure;

  /** Part of one file at the version a turn's assistants read. */
  model ChatPage {
    path: string;
    commit: string;
    @minValue(1) from: int32;
    @minValue(1) to: int32;
    @minValue(1) total: int32;
    @maxItems(600) lines: string[];
  }

  /** The lines behind a place named in an answer. Files that usually hold secrets are refused. */
  @route("/turns/{id}/page")
  @get
  op page(@path id: string, @query path: string, @query @minValue(1) line?: int32): ChatPage | Failure;

  /** Replace this member’s existing grants and pending codes with a one-time pairing code. */
  @useAuth(ChatBrowser)
  @route("/devices")
  @post
  op pair(@body body?: {}):
    | {
        @pattern("^[0-9a-f]{64}$") token: string;
        expiresIn: 120;
      }
    | Failure;

  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatExchange {}

  /** Redeem a one-time code sent as a bearer credential. The device grant ends with the parent session or process. */
  @useAuth(ChatPairingCode)
  @route("/devices/exchange")
  @post
  op exchange(@body body: ChatExchange):
    | {
        @pattern("^[0-9a-f]{64}$") token: string;
        expiresIn: 600;
      }
    | Failure;

  @useAuth(ChatBrowser)
  @route("/devices")
  @delete
  op revoke():
    | {
        revoked: true;
      }
    | Failure;

  @route("/threads")
  @post
  op create(@body body?: {}):
    | {
        id: string;
      }
    | Failure;

  /** Most recently touched first. */
  @route("/threads")
  @get
  op list():
    | {
        @maxItems(100) threads: ChatThreadSummary[];
      }
    | Failure;

  model ChatThreadSummary {
    id: string;
    title: string;

    /** Absent until the chat is filed. */
    place?: ChatFiling;
  }

  /** Where a chat is filed, so every computer groups it the same way. IDs only. */
  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatFiling {
    /** The mode it was opened in, as the sidebar names them. */
    mode: "software" | "capital-projects" | "nuclear-grade";

    /** The workspace project. Absent for a chat that belongs to no project. */
    @minLength(1) @maxLength(200) project?: string;

    /** For a side chat: the request it was opened from. */
    origin?: ChatOrigin;
  }

  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatOrigin {
    @minLength(1) @maxLength(200) thread: string;
    @minLength(1) @maxLength(200) turn: string;
  }

  /**
   * File a chat that is not filed yet. One that is stays where it is. Returns where the chat is filed.
   * The origin must be a request in another of this person's chats.
   */
  @route("/threads/{id}/place")
  @put
  op place(@path id: string, @body body: ChatFiling): ChatFiling | Failure;

  /** Refused while this thread has a running turn. */
  @route("/threads/{id}")
  @delete
  op remove(@path id: string):
    | {
        deleted: true;
      }
    | Failure;

  @route("/threads/{id}")
  @get
  op read(@path id: string): ChatThread | Failure;

  model ChatThread {
    id: string;
    @maxItems(200) turns: ChatTurn[];
    proposals: ChatProposal[];
  }

  /** A source is literal UTF-8 text. A single .tsv attachment selects a direct table lookup. */
  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatSource {
    /** Nonblank, at most 512 UTF-8 bytes. */
    @minLength(1) @maxLength(512) title: string;

    /** Nonblank. One question carries at most 400,000 characters of attached text in all. */
    @minLength(1) @maxLength(400000) text: string;
  }

  alias PictureType = "image/png" | "image/jpeg" | "image/webp";

  /** A picture for assistants that can see. Its bytes must match its type. */
  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatPicture {
    /** Nonblank, at most 512 UTF-8 bytes. */
    @minLength(1) @maxLength(512) title: string;

    type: PictureType;

    /** Base64. At most 1,500,000 bytes once decoded. */
    @minLength(1) @maxLength(2000000) @pattern("^[A-Za-z0-9+/]+={0,2}$") data: string;
  }

  /** Something attached to a question. It stays with the conversation, so later questions can be about it. */
  model ChatFile {
    id: string;
    title: string;
    kind: "text" | "image";

    /** Media type of the stored content. */
    type: string;

    /** Characters of a text, bytes of a picture. */
    @minValue(0) size: int32;
  }

  /** The stored content of one attachment, for the person who attached it. */
  @route("/files/{id}")
  @get
  op file(@path id: string):
    | {
        @header contentType: "application/octet-stream";
        @body content: bytes;
      }
    | Failure;

  alias EffectiveDepth = "quick" | "grounded" | "research" | "council" | "deep";
  alias Terminal = "completed" | "failed" | "cancelled" | "interrupted";
  alias TurnState = "running" | Terminal;

  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatStart {
    /** Nonblank, at most 8192 UTF-8 bytes. A challenge repeats the basis question verbatim. */
    @minLength(1) @maxLength(8192) question: string;

    /** Opaque retry key scoped to this thread. */
    @pattern("^[a-zA-Z0-9_-]{1,128}$") requestKey: string;

    depth?: "auto" | EffectiveDepth;

    /**
     * Solo answers default to the primary model. The challenger must be separately
     * configured and distinct. Omit for Council, challenge and direct table lookup.
     */
    seat?: "primary" | "challenger";

    /**
     * Who answers, by seat ID. One for a single answer; two to four for Council. For Deep research
     * the first leads and the rest share the reading. A question goes to these seats only.
     */
    @minItems(1) @maxItems(4) @uniqueItems seats?: string[];

    /** Let the chosen seats search the web for this question. */
    web?: boolean;

    /** Council only: a second round in which each seat tests the others' unnamed answers. */
    challenge?: boolean;

    /** Omit to continue the latest turn, or pass null to start a new root. */
    parentTurnId?: string | null;

    /** Completed turn in this thread. Reuses its passages without prior answers or new sources. */
    challengeOf?: string;

    @maxItems(6) sources?: ChatSource[];

    /**
     * A place from /places the chosen seats may look things up in. Look-ups only read, and what they
     * return goes to those seats. For Chat and Council, with web search off.
     */
    @pattern("^(work|repo-[0-9a-f]{24})$") about?: string;

    /** Sent only to seats that can see pictures. Not for Deep research. */
    @maxItems(6) pictures?: ChatPicture[];
  }

  /** Submission and identical replays both return the same turn ID with status 202. */
  @route("/threads/{id}/turns")
  @post
  op start(@path id: string, @body body: ChatStart):
    | {
        @statusCode _: 202;
        @body accepted: ChatAttempt;
      }
    | Failure;

  model ChatAttempt {
    turnId: string;
  }

  /** Resolve an uncertain submission without repeating generation. */
  @route("/threads/{id}/attempts/{key}")
  @get
  op attempt(@path id: string, @path key: string): ChatAttempt | Failure;

  model ChatCitation {
    id: string;
    sourceId: string;
    revision: string;
    title: string;
    authority: string;
    date: string | null;
    historical: boolean;

    /** SHA-256 of the entire attached text. */
    @pattern("^[0-9a-f]{64}$") digest: string;

    /** SHA-256 of the exact quote. */
    @pattern("^[0-9a-f]{64}$") excerptDigest: string;

    quote: string;
  }

  model ChatPassage extends ChatCitation {
    @pattern("^L[1-9][0-9]*$") locator: string;
  }

  model ChatCell extends ChatCitation {
    @pattern("^R[1-9][0-9]*C[1-9][0-9]*$") locator: string;
    @minValue(2) row: int32;
    @minValue(2) column: int32;
    keyHeader: string;
    rowKey: string;
    header: string;
    label: string;
    unit: string | null;
  }

  @jsonSchema
  @extension("unevaluatedProperties", false)
  model ChatTurn {
    turnId: string;
    parentTurnId: string | null;
    question: string;
    `model`: string;
    depth: EffectiveDepth;
    reason: string;
    state: TurnState;

    /** Last committed event. Resume strictly after this sequence. */
    @minValue(0) seq: int32;

    answer: string;
    @maxItems(6) citations: (ChatPassage | ChatCell)[];
    challengeOf?: string;
    lookup?: true;
    @minItems(1) @maxItems(4) seats?: string[];

    /** Web search was allowed for this turn. */
    web?: true;

    /** What the assistants could look into. A repository is read at one commit by all of them. */
    about?: ChatAbout;

    /** Every look-up made for this answer, in order. */
    @maxItems(400) looked?: string[];

    /** What the person attached, in order. */
    @maxItems(12) files?: ChatFile[];

    /** Council: each seat's own answer. Deep research: each reading track's notes. The answer field then holds what was made of them. */
    @maxItems(8) replies?: ChatReply[];

    /** Pages the seats opened or cited, in the order found. */
    @maxItems(200) links?: ChatLink[];
  }

  model ChatAbout {
    id: string;
    name: string;
    branch?: string;
    commit?: string;
  }

  model ChatReply {
    /** A seat ID in Council, or a track ID in Deep research. Unique within the turn. */
    seat: string;
    name: string;
    state: "running" | "answered" | "failed";
    text: string;

    /** The second-round note, when a challenge was asked for. */
    challenge?: string;

    /** Why a seat has no answer. A missing seat is shown, never replaced. */
    reason?: string;
  }

  model ChatLink {
    @maxLength(2048) url: string;
    @maxLength(512) title: string;
  }

  @route("/turns/{id}")
  @get
  op readTurn(@path id: string): ChatTurn | Failure;

  /** Cancellation returns the committed outcome, including a completion that won the race. */
  @route("/turns/{id}/cancel")
  @post
  op cancel(@path id: string, @body body?: {}):
    | {
        state: TurnState;
      }
    | Failure;

  model ChatEventBase {
    turnId: string;
    @minValue(1) seq: int32;
    text: string;
  }

  /** The JSON payload of a single SSE data field. */
  @jsonSchema
  @extension("type", "object")
  @extension("unevaluatedProperties", false)
  union ChatFrame {
    stage: {
      ...ChatEventBase,
      kind: "stage",

      /** Present when one assistant's own step changed, while the others work on. */
      seat?: string,
    },
    delta: {
      ...ChatEventBase,
      kind: "delta",

      /** Present when the text belongs to one seat's own answer. */
      seat?: string,
    },
    reply: {
      ...ChatEventBase,
      kind: "reply",
      seat: string,
      state: "running" | "answered" | "failed",
    },
    challenge: {
      ...ChatEventBase,
      kind: "challenge",
      seat: string,
    },
    look: {
      ...ChatEventBase,
      kind: "look",

      /** Present when one of several assistants made the look-up. */
      seat?: string,
    },
    link: {
      ...ChatEventBase,
      kind: "link",
      link: ChatLink,
    },
    source: {
      ...ChatEventBase,
      kind: "source",
      citation: ChatPassage | ChatCell,
    },
    finished: {
      ...ChatEventBase,
      kind: "finished",
      state: Terminal,
    },
  }

  /** Server-sent events, one ChatFrame per data field. Omit after to replay from sequence one. */
  @route("/turns/{id}/events")
  @get
  op events(@path id: string, @query @minValue(0) after?: int32):
    | {
        @header contentType: "text/event-stream";
        @body body: string;
      }
    | Failure;

  model ChatHold {
    id: string;
    state: "held" | "withdrawn";
  }

  model ChatProposal extends ChatHold {
    turnId: string;
    title: string;
    body: string;
  }

  /** The path ID is the thread ID. Only a completed turn can back a private hold. */
  @route("/briefs/{id}/proposals")
  @post
  op hold(
    @path id: string,
    @body proposal: {
      @minLength(1) @maxLength(128) turnId: string;

      /** Nonblank, at most 256 UTF-8 bytes. */
      @minLength(1) @maxLength(256) title: string;

      /** Nonblank, at most 65536 UTF-8 bytes. */
      @minLength(1) @maxLength(65536) body: string;
    },
  ): ChatHold | Failure;

  @route("/proposals/{id}/withdraw")
  @post
  op withdraw(@path id: string, @body body?: {}):
    | {
        id: string;
        state: "withdrawn";
      }
    | Failure;
}
