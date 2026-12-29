import { create } from "zustand";

interface ListingPhotoModerationState {
  slug: string | null;
  canFlag: boolean;
  canModerate: boolean;
  flaggedPhotoIds: number[];
  hiddenPhotoIds: number[];
  setFromGallery: (
    slug: string,
    perms: { canFlag: boolean; canModerate: boolean; flaggedPhotoIds: number[] }
  ) => void;
  markFlagged: (photoId: number) => void;
  markHidden: (photoId: number) => void;
}

export const useListingPhotoModeration = create<ListingPhotoModerationState>((set) => ({
  slug: null,
  canFlag: false,
  canModerate: false,
  flaggedPhotoIds: [],
  hiddenPhotoIds: [],
  setFromGallery: (slug, perms) =>
    set({
      slug,
      canFlag: perms.canFlag,
      canModerate: perms.canModerate,
      flaggedPhotoIds: perms.flaggedPhotoIds,
    }),
  markFlagged: (photoId) =>
    set((s) => ({
      flaggedPhotoIds: s.flaggedPhotoIds.includes(photoId)
        ? s.flaggedPhotoIds
        : [...s.flaggedPhotoIds, photoId],
    })),
  markHidden: (photoId) =>
    set((s) => ({
      hiddenPhotoIds: s.hiddenPhotoIds.includes(photoId)
        ? s.hiddenPhotoIds
        : [...s.hiddenPhotoIds, photoId],
      flaggedPhotoIds: s.flaggedPhotoIds.filter((id) => id !== photoId),
    })),
}));
