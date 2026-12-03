export type FollowChange = {
  followerId: string;
  followedId: string;
  following: boolean;
};

export const FOLLOW_CHANGE_EVENT = "mv:follow-change";

export function emitFollowChange(change: FollowChange) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<FollowChange>(FOLLOW_CHANGE_EVENT, { detail: change }));
}
