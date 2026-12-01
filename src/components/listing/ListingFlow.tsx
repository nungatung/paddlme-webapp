import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type SyntheticEvent,
} from "react";
import type { User } from "firebase/auth";
import type { Unsubscribe } from "firebase/firestore";
import { Kayak, PersonStanding, Ship, Waves } from "lucide-react";

type Category = "kayak" | "sup" | "jetSki";
type ListingPhoto = { file: File; preview: string };
type PlaceSuggestion = {
  name: string;
  display_name: string;
  place_type: string;
  latitude: number | null;
  longitude: number | null;
};

const categories: {
  value: Category;
  name: string;
  description: string;
}[] = [
  {
    value: "kayak",
    name: "Kayak",
    description: "Single and double kayaks",
  },
  {
    value: "sup",
    name: "SUP board",
    description: "Stand-up paddleboards",
  },
  {
    value: "jetSki",
    name: "Jet Ski",
    description: "Personal watercraft",
  },
];

const steps = [
  { title: "Equipment type", short: "Type" },
  { title: "Basic details", short: "Details" },
  { title: "Photos", short: "Photos" },
  { title: "Pricing", short: "Price" },
  { title: "Delivery", short: "Delivery" },
  { title: "Availability", short: "Dates" },
  { title: "Location", short: "Location" },
  { title: "Review", short: "Review" },
];

function getLocalDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatMonth(date: Date): string {
  return new Intl.DateTimeFormat("en-NZ", {
    month: "long",
    year: "numeric",
  }).format(date);
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(parseLocalDate(value));
}

function formatPrice(value: string | number): string {
  const amount = typeof value === "number" ? value : Number(value) || 0;
  return new Intl.NumberFormat("en-NZ", {
    style: "currency",
    currency: "NZD",
    maximumFractionDigits: 0,
  }).format(amount);
}

function placeLabel(place: PlaceSuggestion): string {
  return place.display_name.replace(/,\s*New Zealand$/i, "");
}

function getInitial(user: User): string {
  return (user.displayName || user.email || "P").trim().charAt(0).toUpperCase();
}

async function compressPhoto(file: File): Promise<File> {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This photo could not be opened."));
    });

    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser couldn't prepare this photo.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error("This photo couldn't be compressed."));
        },
        "image/jpeg",
        0.85,
      );
    });
    const basename = file.name.replace(/\.[^.]+$/, "") || "paddlme-photo";
    return new File([blob], `${basename}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now(),
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export default function ListingFlow() {
  const [user, setUser] = useState<User | null>(null);
  const [profileImageUrl, setProfileImageUrl] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [step, setStep] = useState(0);
  const [category, setCategory] = useState<Category | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [featureDraft, setFeatureDraft] = useState("");
  const [photos, setPhotos] = useState<ListingPhoto[]>([]);
  const [pricePerHour, setPricePerHour] = useState("");
  const [securityDeposit, setSecurityDeposit] = useState("");
  const [offersDelivery, setOffersDelivery] = useState(false);
  const [requiresPickup, setRequiresPickup] = useState(true);
  const [deliveryFee, setDeliveryFee] = useState("");
  const [deliveryRadius, setDeliveryRadius] = useState("");
  const [availableEveryDay, setAvailableEveryDay] = useState(true);
  const [unavailableDates, setUnavailableDates] = useState<string[]>([]);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [beachName, setBeachName] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [selectedLocation, setSelectedLocation] =
    useState<PlaceSuggestion | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [locationSearchError, setLocationSearchError] = useState("");
  const [stepError, setStepError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [publishedId, setPublishedId] = useState("");

  const photosRef = useRef(photos);
  photosRef.current = photos;

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: Unsubscribe | undefined;
    void (async () => {
      try {
        const [{ auth }, authModule] = await Promise.all([
          import("../../lib/firebase"),
          import("firebase/auth"),
        ]);
        if (cancelled) return;
        unsubscribe = authModule.onAuthStateChanged(
          auth,
          (nextUser) => {
            setUser(nextUser);
            setProfileImageUrl(nextUser?.photoURL || "");
            setAuthLoading(false);
            setAuthError("");
          },
          (error) => {
            console.error("Failed to check listing authorisation:", error);
            setAuthError("We couldn't check your account. Refresh the page to try again.");
            setAuthLoading(false);
          },
        );
      } catch (error) {
        console.error("Failed to initialize the listing flow:", error);
        if (!cancelled) {
          setAuthError("We couldn't connect to your account. Refresh the page to try again.");
          setAuthLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    void (async () => {
      try {
        const [{ db }, firestore] = await Promise.all([
          import("../../lib/firebase"),
          import("firebase/firestore"),
        ]);
        const userSnapshot = await firestore.getDoc(
          firestore.doc(db, "users", user.uid),
        );
        const imageUrl = userSnapshot.data()?.profileImageUrl;
        if (!cancelled && typeof imageUrl === "string" && imageUrl.trim()) {
          setProfileImageUrl(imageUrl);
        }
      } catch (error) {
        console.error("Failed to load the listing user's profile image:", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    return () => {
      photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.preview));
    };
  }, []);

  useEffect(() => {
    const queryText = locationQuery.trim();
    if (queryText.length < 2 || selectedLocation) {
      setSuggestions([]);
      setSearchingLocation(false);
      setLocationSearchError("");
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(() => {
      setSearchingLocation(true);
      setLocationSearchError("");
      void (async () => {
        try {
          const [{ httpsCallable, getFunctions }] = await Promise.all([
            import("firebase/functions"),
          ]);
          const search = httpsCallable<
            { query: string },
            { results?: PlaceSuggestion[] }
          >(getFunctions(), "geocodeLocation");
          const response = await search({ query: queryText });
          if (cancelled) return;
          setSuggestions(response.data.results || []);
        } catch (error) {
          console.error("Location suggestions failed:", error);
          if (!cancelled) {
            setSuggestions([]);
            setLocationSearchError("Location search is temporarily unavailable.");
          }
        } finally {
          if (!cancelled) setSearchingLocation(false);
        }
      })();
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [locationQuery, selectedLocation]);

  function addFeature() {
    const next = featureDraft.trim();
    if (!next || features.length >= 12) return;
    if (features.some((item) => item.toLowerCase() === next.toLowerCase())) {
      setStepError("That included item is already on your list.");
      return;
    }
    setFeatures((current) => [...current, next]);
    setFeatureDraft("");
    setStepError("");
  }

  function updatePhotos(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    if (!selected.length) return;
    setStepError("");

    const remaining = Math.max(0, 5 - photos.length);
    if (selected.length > remaining) {
      setStepError("You can add up to five photos. The first one will be your cover.");
    }

    const accepted = selected.slice(0, remaining);
    const invalid = accepted.find(
      (file) => !file.type.startsWith("image/") || file.size > 20 * 1024 * 1024,
    );
    if (invalid) {
      setStepError("Choose image files smaller than 20 MB each.");
      return;
    }
    setPhotos((current) => [
      ...current,
      ...accepted.map((file) => ({
        file,
        preview: URL.createObjectURL(file),
      })),
    ]);
  }

  function removePhoto(index: number) {
    const photo = photos[index];
    if (photo) URL.revokeObjectURL(photo.preview);
    setPhotos((current) =>
      current.filter((_, photoIndex) => photoIndex !== index),
    );
  }

  function toggleUnavailableDate(value: string) {
    if (value < getLocalDateValue(new Date())) return;
    setUnavailableDates((current) =>
      current.includes(value)
        ? current.filter((date) => date !== value)
        : [...current, value].sort(),
    );
  }

  function validateStep(): boolean {
    setStepError("");
    if (step === 0 && !category) {
      setStepError("Choose the equipment type that best describes your gear.");
      return false;
    }
    if (step === 1) {
      if (title.trim().length < 10) {
        setStepError("Add a listing title that is at least 10 characters long.");
        return false;
      }
      if (description.trim().length < 50) {
        setStepError("Add a description of at least 50 characters.");
        return false;
      }
    }
    if (step === 2 && photos.length === 0) {
      setStepError("Add at least one photo to continue.");
      return false;
    }
    if (step === 3) {
      const price = Number(pricePerHour);
      if (!Number.isInteger(price) || price < 10) {
        setStepError("Enter a whole-number hourly price of at least NZ$10.");
        return false;
      }
      if (
        securityDeposit.trim() &&
        (!Number.isSafeInteger(Number(securityDeposit)) ||
          Number(securityDeposit) < 0)
      ) {
        setStepError("Enter a valid whole-number security deposit.");
        return false;
      }
    }
    if (step === 4 && !offersDelivery && !requiresPickup) {
      setStepError("Choose at least one way for renters to receive the equipment.");
      return false;
    }
    if (
      step === 4 &&
      offersDelivery &&
      ((deliveryFee.trim() &&
        (!Number.isInteger(Number(deliveryFee)) || Number(deliveryFee) < 0)) ||
        (deliveryRadius.trim() &&
          (!Number.isInteger(Number(deliveryRadius)) ||
            Number(deliveryRadius) <= 0)))
    ) {
      setStepError("Enter a valid whole-number delivery fee and radius.");
      return false;
    }
    if (step === 6) {
      if (!beachName.trim()) {
        setStepError("Enter the nearest beach or handover location.");
        return false;
      }
      if (!selectedLocation) {
        setStepError("Choose a general area from the location suggestions.");
        return false;
      }
    }
    return true;
  }

  function moveNext() {
    if (!validateStep()) return;
    if (step < steps.length - 1) setStep((current) => current + 1);
  }

  function movePrevious() {
    setStepError("");
    setStep((current) => Math.max(0, current - 1));
  }

  function validateListing(): boolean {
    const checks: [boolean, number, string][] = [
      [Boolean(category), 0, "Choose an equipment type before publishing."],
      [title.trim().length >= 10, 1, "Add a listing title of at least 10 characters."],
      [description.trim().length >= 50, 1, "Add a description of at least 50 characters."],
      [photos.length > 0, 2, "Add at least one listing photo."],
      [Number.isInteger(Number(pricePerHour)) && Number(pricePerHour) >= 10, 3, "Enter a whole-number hourly price of at least NZ$10."],
      [
        !securityDeposit.trim() ||
          (Number.isSafeInteger(Number(securityDeposit)) &&
            Number(securityDeposit) >= 0),
        3,
        "Enter a valid whole-number security deposit.",
      ],
      [offersDelivery || requiresPickup, 4, "Choose at least one handover option."],
      [
        !offersDelivery ||
          ((!deliveryFee.trim() ||
            (Number.isInteger(Number(deliveryFee)) &&
              Number(deliveryFee) >= 0)) &&
            (!deliveryRadius.trim() ||
              (Number.isInteger(Number(deliveryRadius)) &&
                Number(deliveryRadius) > 0))),
        4,
        "Enter a valid whole-number delivery fee and radius.",
      ],
      [Boolean(beachName.trim()) && Boolean(selectedLocation), 6, "Add a handover location and choose a general area."],
    ];
    const invalid = checks.find(([valid]) => !valid);
    if (!invalid) {
      setStepError("");
      return true;
    }
    setStep(invalid[1]);
    setStepError(invalid[2]);
    return false;
  }

  async function publishListing(event?: SyntheticEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!user || publishing) return;
    if (!validateListing() || !category || !selectedLocation) return;

    setPublishing(true);
    setPublishError("");
    let imageStorage: typeof import("firebase/storage") | null = null;
    const uploadedRefs: import("firebase/storage").StorageReference[] = [];

    try {
      const [{ db }, firestore, storage] = await Promise.all([
        import("../../lib/firebase"),
        import("firebase/firestore"),
        import("firebase/storage"),
      ]);
      imageStorage = storage;
      const userSnapshot = await firestore.getDoc(
        firestore.doc(db, "users", user.uid),
      );
      const userData = userSnapshot.data();
      const ownerName =
        (typeof userData?.name === "string" && userData.name.trim()) ||
        user.displayName ||
        user.email?.split("@")[0] ||
        "Paddlme member";
      const listingRef = firestore.doc(firestore.collection(db, "equipment"));
      const imageUrls: string[] = [];

      for (let index = 0; index < photos.length; index += 1) {
        const compressed = await compressPhoto(photos[index].file);
        const imageRef = storage.ref(
          storage.getStorage(),
          `equipment_images/${listingRef.id}_${index}.jpg`,
        );
        uploadedRefs.push(imageRef);
        const uploaded = await storage.uploadBytes(imageRef, compressed, {
          contentType: "image/jpeg",
        });
        imageUrls.push(await storage.getDownloadURL(uploaded.ref));
      }

      const now = new Date().toISOString();
      const listing = {
        id: listingRef.id,
        ownerId: user.uid,
        ownerName,
        isVerified: false,
        ownerImageUrl:
          typeof userData?.profileImageUrl === "string"
            ? userData.profileImageUrl
            : user.photoURL,
        title: title.trim(),
        description: description.trim(),
        category,
        pricePerHour: Number(pricePerHour),
        securityDeposit: securityDeposit.trim()
          ? Number(securityDeposit)
          : 0,
        imageUrls,
        location: placeLabel(selectedLocation),
        nearestLocation: beachName.trim(),
        latitude: null,
        longitude: null,
        isAvailable: true,
        createdAt: now,
        updatedAt: now,
        viewCount: 0,
        rating: 0,
        reviewCount: 0,
        features,
        capacity: 1,
        offersDelivery,
        deliveryFee:
          offersDelivery && deliveryFee.trim()
            ? Number(deliveryFee)
            : null,
        deliveryRadius:
          offersDelivery && deliveryRadius.trim()
            ? Number(deliveryRadius)
            : null,
        requiresPickup,
        availableAllDays: availableEveryDay,
        unavailableDates: availableEveryDay ? [] : unavailableDates,
      };
      await firestore.setDoc(listingRef, listing);
      setPublishedId(listingRef.id);
    } catch (error) {
      console.error("Failed to publish listing:", error);
      if (imageStorage && uploadedRefs.length > 0) {
        const cleanupResults = await Promise.allSettled(
          uploadedRefs.map((imageRef) => imageStorage!.deleteObject(imageRef)),
        );
        cleanupResults.forEach((result) => {
          if (result.status === "rejected") {
            console.error("Failed to clean up listing photo:", result.reason);
          }
        });
      }
      setPublishError(
        error instanceof Error && error.message
          ? error.message
          : "We couldn't publish your listing. Please check your connection and try again.",
      );
    } finally {
      setPublishing(false);
    }
  }

  const selectedCategory = categories.find((item) => item.value === category);
  const calendarDays = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first);
    start.setDate(first.getDate() - offset);
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date;
    });
  }, [calendarMonth]);

  if (authLoading) {
    return (
      <div className="rounded-3xl border border-line bg-white px-6 py-14 text-center text-sm font-semibold text-muted shadow-sm" role="status">
        Preparing your listing workspace…
      </div>
    );
  }

  if (!user) {
    return (
      <section className="rounded-3xl border border-line bg-white px-6 py-14 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-ocean-50 text-ocean-700" aria-hidden="true">
          <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v18M3 12h18" />
          </svg>
        </div>
        <h2 className="mt-5 text-2xl font-extrabold text-ocean-950">Sign in to list your gear</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
          Create a Paddlme account or log in to share your equipment with people nearby.
        </p>
        {authError && <p className="mx-auto mt-4 max-w-md text-sm font-semibold text-red-700" role="alert">{authError}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" data-auth="login" className="cursor-pointer rounded-full bg-ocean-950 px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-ocean-800">
            Log in
          </button>
          <button type="button" data-auth="signup" className="cursor-pointer rounded-full border border-line bg-white px-6 py-3 text-sm font-bold text-ink transition-colors hover:bg-[#f6f8f9]">
            Create account
          </button>
        </div>
      </section>
    );
  }

  if (publishedId) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-line bg-white px-6 py-12 text-center shadow-sm sm:px-10">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-3xl text-emerald-700" aria-hidden="true">✓</div>
        <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-700">Ready for the water</p>
        <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-ocean-950">Your listing is live</h2>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted">
          {title} is published and available for renters to discover.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <a href={`/listing/${encodeURIComponent(publishedId)}`} className="cursor-pointer rounded-full bg-ocean-950 px-6 py-3 text-sm font-bold text-white no-underline hover:bg-ocean-800">
            View listing
          </a>
          <a href="/profile" className="cursor-pointer rounded-full border border-line px-6 py-3 text-sm font-bold text-ink no-underline hover:bg-[#f6f8f9]">
            Go to profile
          </a>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={publishListing} className="grid items-start gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
      <aside className="rounded-3xl border border-line bg-white p-4 shadow-sm lg:sticky lg:top-24">
        <div className="px-3 pb-4 pt-2">
          <p className="mt-1 text-lg font-extrabold text-ocean-950">Create a listing</p>
        </div>
        <ol className="grid grid-cols-4 gap-1 sm:grid-cols-8 lg:grid-cols-1 lg:gap-1">
          {steps.map((item, index) => {
            const state = index < step ? "complete" : index === step ? "current" : "upcoming";
            return (
              <li key={item.title}>
                <button
                  type="button"
                  disabled={index > step}
                  onClick={() => {
                    if (index < step) {
                      setStepError("");
                      setStep(index);
                    }
                  }}
                  aria-current={index === step ? "step" : undefined}
                  className={`flex w-full flex-col items-center gap-1 rounded-xl px-2 py-2 text-center transition-colors lg:flex-row lg:gap-3 lg:px-3 lg:py-2.5 lg:text-left ${
                    state === "current"
                      ? "cursor-default bg-ocean-50 text-ocean-950"
                      : state === "complete"
                        ? "cursor-pointer text-emerald-800 hover:bg-emerald-50"
                        : "cursor-default text-muted"
                  }`}
                >
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
                    state === "current"
                      ? "bg-ocean-700 text-white"
                      : state === "complete"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-100 text-muted"
                  }`}>
                    {state === "complete" ? "✓" : index + 1}
                  </span>
                  <span className="hidden text-sm font-bold lg:block">{item.title}</span>
                  <span className="text-[10px] font-bold leading-none sm:text-xs lg:hidden">{item.short}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-4 hidden rounded-2xl bg-[#f7f9fa] p-4 lg:block">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center overflow-hidden rounded-full bg-ocean-50 text-sm font-extrabold text-ocean-700">
              {profileImageUrl ? <img src={profileImageUrl} alt="" className="h-full w-full object-cover" /> : getInitial(user)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold text-ocean-950">{user.displayName || "Your account"}</p>
              <p className="truncate text-[11px] text-muted">{user.email}</p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">Your progress is kept in this browser until you publish.</p>
        </div>
      </aside>

      <section className="overflow-hidden rounded-3xl border border-line bg-white shadow-sm">
        <header className="border-b border-line px-5 py-5 sm:px-8 sm:py-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ocean-500">Step {step + 1} of {steps.length}</p>
              <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-ocean-950 sm:text-[28px]">{stepHeading(step)}</h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted">{stepSubtitle(step)}</p>
            </div>
            <a href="/profile" className="shrink-0 cursor-pointer rounded-full px-3 py-2 text-sm font-bold text-muted no-underline transition-colors hover:bg-[#f6f8f9] hover:text-ink">Exit</a>
          </div>
        </header>

        <div className="min-h-[400px] px-5 py-6 sm:px-8 sm:py-8">
          {stepError && (
            <p className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700" role="alert">
              {stepError}
            </p>
          )}

          {step === 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
              {categories.map((item) => {
                const selected = category === item.value;
                return (
                  <button
                    type="button"
                    key={item.value}
                    aria-pressed={selected}
                    onClick={() => {
                      setCategory(item.value);
                      setStepError("");
                    }}
                    className={`group cursor-pointer rounded-2xl border p-5 text-left transition-all hover:-translate-y-0.5 ${
                      selected
                        ? "border-ocean-600 bg-ocean-50 shadow-[0_8px_24px_rgba(0,73,102,0.10)]"
                        : "border-line bg-white hover:border-ocean-300 hover:bg-[#fbfcfc]"
                    }`}
                  >
                    <span className={`grid h-12 w-12 place-items-center rounded-2xl ${
                      selected ? "bg-ocean-700 text-white" : "bg-[#f1f5f6] text-ocean-700"
                    }`}>
                      <CategoryIcon category={item.value} />
                    </span>
                    <span className="mt-5 block text-base font-extrabold text-ocean-950">{item.name}</span>
                    <span className="mt-1 block text-sm leading-5 text-muted">{item.description}</span>
                    {selected && <span className="mt-4 inline-flex text-xs font-extrabold text-ocean-700">Selected ✓</span>}
                  </button>
                );
              })}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-6">
              <Field label="Listing title" hint="At least 10 characters">
                <input value={title} onChange={(event) => setTitle(event.target.value)} minLength={10} maxLength={100} required placeholder="e.g. Seaflo single sit-on kayak for bay exploring" className="auth-input" />
              </Field>
              <Field label="Description" hint="At least 50 characters">
                <textarea value={description} onChange={(event) => setDescription(event.target.value)} minLength={50} maxLength={3000} required rows={6} placeholder="Describe the equipment, its condition, and what makes it a great day out…" className="auth-input resize-y" />
                <p className="mt-1.5 text-right text-xs text-muted">{description.length}/3000</p>
              </Field>
              <div>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <label className="block text-sm font-extrabold text-ink">What’s included</label>
                    <p className="mt-1 text-xs text-muted">List the extras that come with the rental.</p>
                  </div>
                  <span className="text-xs font-semibold text-muted">{features.length}/12</span>
                </div>
                {features.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {features.map((feature) => (
                      <li key={feature} className="inline-flex items-center gap-2 rounded-full border border-line bg-[#f8fafb] py-1.5 pl-3 pr-1.5 text-sm font-semibold text-ink">
                        {feature}
                        <button type="button" onClick={() => setFeatures((current) => current.filter((item) => item !== feature))} className="grid h-6 w-6 cursor-pointer place-items-center rounded-full text-muted hover:bg-red-50 hover:text-red-700" aria-label={`Remove ${feature}`}>×</button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex gap-2">
                  <input value={featureDraft} onChange={(event) => setFeatureDraft(event.target.value)} onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addFeature();
                    }
                  }} maxLength={80} placeholder="e.g. Life jacket" className="auth-input min-w-0 flex-1" aria-label="Included item" />
                  <button type="button" onClick={addFeature} disabled={!featureDraft.trim() || features.length >= 12} className="cursor-pointer rounded-xl bg-ocean-950 px-5 text-sm font-bold text-white transition-colors hover:bg-ocean-800 disabled:cursor-not-allowed disabled:opacity-40">Add</button>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold text-ocean-950">Choose up to five photos</p>
                  <p className="mt-1 text-xs text-muted">Use clear, well-lit pictures. Your first photo is the cover.</p>
                </div>
                <span className="rounded-full bg-ocean-50 px-3 py-1.5 text-xs font-extrabold text-ocean-700">{photos.length} / 5</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((photo, index) => (
                  <figure key={`${photo.file.name}-${photo.file.lastModified}-${index}`} className="group relative aspect-square overflow-hidden rounded-2xl border border-line bg-[#f4f7f8]">
                    <img src={photo.preview} alt={`Listing photo ${index + 1}`} className="h-full w-full object-cover" />
                    {index === 0 && (
                      <figcaption className="absolute bottom-3 left-3 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-extrabold text-ocean-950 shadow-sm">★ Cover</figcaption>
                    )}
                    <button type="button" onClick={() => removePhoto(index)} aria-label={`Remove photo ${index + 1}`} className="absolute right-2 top-2 grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-ocean-950/75 text-lg text-white opacity-100 transition-opacity hover:bg-red-700 sm:opacity-0 sm:group-hover:opacity-100">×</button>
                  </figure>
                ))}
                {photos.length < 5 && (
                  <label className="flex aspect-square cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-ocean-200 bg-ocean-50/50 px-4 text-center transition-colors hover:border-ocean-500 hover:bg-ocean-50">
                    <span className="grid h-12 w-12 place-items-center rounded-full bg-white text-2xl font-light text-ocean-700 shadow-sm">+</span>
                    <span className="mt-3 text-sm font-extrabold text-ocean-950">Add photos</span>
                    <span className="mt-1 text-xs text-muted">JPEG, PNG or WebP</span>
                    <input type="file" accept="image/*" multiple onChange={updatePhotos} className="sr-only" />
                  </label>
                )}
              </div>
              <p className="mt-5 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900">Photos are resized before upload. The first photo is used as the listing cover.</p>
            </div>
          )}

          {step === 3 && (
            <div className="max-w-xl">
              <label htmlFor="listing-hourly-price" className="block text-sm font-extrabold text-ink">Price per hour</label>
              <p className="mt-1 text-xs text-muted">Set a clear hourly rate. You can update it later.</p>
              <div className="mt-3 flex min-w-0 items-center rounded-xl border border-line bg-white transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                <span className="flex shrink-0 items-center gap-2 border-r border-line px-4 py-4 text-sm font-bold text-muted">
                  <span className="text-base text-ink">NZ$</span>
                  <span>/ hour</span>
                </span>
                <input
                  id="listing-hourly-price"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={pricePerHour}
                  onChange={(event) =>
                    setPricePerHour(event.target.value.replace(/\D/g, ""))
                  }
                  required
                  placeholder="35"
                  className="min-w-0 flex-1 rounded-r-xl border-0 bg-transparent px-4 py-4 text-xl font-extrabold text-ink outline-none focus:ring-0"
                />
              </div>
              <div className="mt-5">
                <label htmlFor="listing-security-deposit" className="block cursor-pointer text-sm font-extrabold text-ink">
                  Refundable security deposit <span className="font-semibold text-muted">(optional)</span>
                </label>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Recommended to help protect your gear. It is separate from
                  your hourly rate and shown to renters as a refundable amount.
                </p>
                <div className="mt-3 flex min-w-0 items-center rounded-xl border border-line bg-white transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                  <span className="shrink-0 border-r border-line px-4 py-4 text-base font-bold text-ink">NZ$</span>
                  <input
                    id="listing-security-deposit"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={securityDeposit}
                    onChange={(event) =>
                      setSecurityDeposit(event.target.value.replace(/\D/g, ""))
                    }
                    placeholder="100"
                    aria-label="Optional refundable security deposit in New Zealand dollars"
                    className="min-w-0 flex-1 rounded-r-xl border-0 bg-transparent px-4 py-4 text-xl font-extrabold text-ink outline-none focus:ring-0"
                  />
                </div>
                <p className="mt-2 text-xs text-muted">
                  Leave blank if you do not require a deposit.
                </p>
              </div>
              <div className="mt-8 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-5">
                <p className="text-sm font-extrabold text-emerald-950">A few pricing guideposts for you reference</p>
                <ul className="mt-3 space-y-2 text-sm leading-5 text-emerald-900">
                  <li className="flex gap-2"><span className="text-emerald-600">•</span>Single kayaks: around NZ$30–40/hour</li>
                  <li className="flex gap-2"><span className="text-emerald-600">•</span>Double kayaks: around NZ$40–50/hour</li>
                  <li className="flex gap-2"><span className="text-emerald-600">•</span>SUP boards: around NZ$30–35/hour</li>
                  <li className="flex gap-2"><span className="text-emerald-600">•</span>Jet Skis: around NZ$160–200/hour</li>
                </ul>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <ToggleCard
                title="Allow pickup"
                description="Renters can collect the equipment from you."
                checked={requiresPickup}
                onChange={setRequiresPickup}
                symbol="P"
              />
              <ToggleCard
                title="Offer delivery"
                description="You can deliver the equipment to renters."
                checked={offersDelivery}
                onChange={setOffersDelivery}
                symbol="D"
              />
              {offersDelivery && (
                <div className="mt-5 grid gap-4 rounded-2xl border border-line bg-[#fafcfc] p-4 sm:grid-cols-2 sm:p-5">
                  <Field label="Delivery fee" hint="One-time fee in NZD">
                    <div className="flex min-w-0 items-center rounded-xl border border-line bg-white transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                      <span className="shrink-0 border-r border-line px-3 py-3 text-sm font-bold text-muted">NZ$</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={deliveryFee}
                        onChange={(event) =>
                          setDeliveryFee(event.target.value.replace(/\D/g, ""))
                        }
                        placeholder="20"
                        aria-label="Delivery fee in New Zealand dollars"
                        className="min-w-0 flex-1 rounded-r-xl border-0 bg-transparent px-3 py-3 text-[15px] text-ink outline-none focus:ring-0"
                      />
                    </div>
                  </Field>
                  <Field label="Delivery radius" hint="Maximum distance">
                    <div className="flex min-w-0 items-center rounded-xl border border-line bg-white transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={deliveryRadius}
                        onChange={(event) =>
                          setDeliveryRadius(event.target.value.replace(/\D/g, ""))
                        }
                        placeholder="10"
                        aria-label="Delivery radius in kilometres"
                        className="min-w-0 flex-1 rounded-l-xl border-0 bg-transparent px-3 py-3 text-[15px] text-ink outline-none focus:ring-0"
                      />
                      <span className="shrink-0 border-l border-line px-3 py-3 text-sm font-bold text-muted">km</span>
                    </div>
                  </Field>
                </div>
              )}
              <p className="mt-5 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900">Offering delivery can help your gear reach more renters. You can change these arrangements later.</p>
            </div>
          )}

          {step === 5 && (
            <div>
              <ToggleCard
                title="Available every day"
                description="Your equipment can be booked any day."
                checked={availableEveryDay}
                onChange={(checked) => {
                  setAvailableEveryDay(checked);
                  if (checked) setUnavailableDates([]);
                }}
                symbol="✓"
              />
              {!availableEveryDay && (
                <div className="mt-5 rounded-2xl border border-line p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-extrabold text-ocean-950">Block dates you’re unavailable</p>
                      <p className="mt-1 text-xs text-muted">Choose dates up to one year ahead.</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))} disabled={calendarMonth.getFullYear() === new Date().getFullYear() && calendarMonth.getMonth() === new Date().getMonth()} className="grid h-9 w-9 cursor-pointer place-items-center rounded-full text-xl text-muted hover:bg-[#f6f8f9] disabled:cursor-not-allowed disabled:opacity-30" aria-label="Previous month">‹</button>
                      <p className="min-w-32 text-center text-sm font-extrabold text-ocean-950">{formatMonth(calendarMonth)}</p>
                      <button type="button" onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))} disabled={calendarMonth >= new Date(new Date().getFullYear(), new Date().getMonth() + 12, 1)} className="grid h-9 w-9 cursor-pointer place-items-center rounded-full text-xl text-muted hover:bg-[#f6f8f9] disabled:cursor-not-allowed disabled:opacity-30" aria-label="Next month">›</button>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-7 gap-1 text-center">
                    {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                      <span key={day} className="py-2 text-[10px] font-extrabold uppercase tracking-wide text-muted">{day}</span>
                    ))}
                    {calendarDays.map((date) => {
                      const value = getLocalDateValue(date);
                      const inMonth = date.getMonth() === calendarMonth.getMonth();
                      const todayOrLater = value >= getLocalDateValue(new Date());
                      const selected = unavailableDates.includes(value);
                      const withinRange = value <= getLocalDateValue(new Date(new Date().setFullYear(new Date().getFullYear() + 1)));
                      return (
                        <button
                          key={value}
                          type="button"
                          disabled={!inMonth || !todayOrLater || !withinRange}
                          aria-pressed={selected}
                          onClick={() => toggleUnavailableDate(value)}
                          className={`mx-auto grid h-9 w-9 place-items-center rounded-full text-xs font-bold transition-colors ${
                            !inMonth || !todayOrLater || !withinRange
                              ? "cursor-not-allowed text-gray-300"
                              : selected
                                ? "cursor-pointer bg-red-600 text-white"
                                : value === getLocalDateValue(new Date())
                                  ? "cursor-pointer bg-ocean-100 text-ocean-900 ring-1 ring-ocean-500"
                                  : "cursor-pointer text-ink hover:bg-ocean-50"
                          }`}
                          aria-label={`${formatDate(value)}${selected ? " unavailable" : ""}`}
                        >
                          {date.getDate()}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                    <p className="text-xs font-semibold text-muted">
                      {unavailableDates.length
                        ? `${unavailableDates.length} date${unavailableDates.length === 1 ? "" : "s"} blocked`
                        : "No blocked dates yet"}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => {
                        const today = new Date();
                        const nextSeven = Array.from({ length: 7 }, (_, index) => {
                          const date = new Date(today);
                          date.setDate(today.getDate() + index);
                          return getLocalDateValue(date);
                        });
                        setUnavailableDates((current) => [...new Set([...current, ...nextSeven])].sort());
                      }} className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#f6f8f9]">Block next 7 days</button>
                      <button type="button" onClick={() => {
                        const today = new Date();
                        const weekends: string[] = [];
                        for (let index = 0; index < 365; index += 1) {
                          const date = new Date(today);
                          date.setDate(today.getDate() + index);
                          if (date.getDay() === 0 || date.getDay() === 6) weekends.push(getLocalDateValue(date));
                        }
                        setUnavailableDates((current) => [...new Set([...current, ...weekends])].sort());
                      }} className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#f6f8f9]">Block weekends</button>
                      {unavailableDates.length > 0 && (
                        <button type="button" onClick={() => setUnavailableDates([])} className="cursor-pointer rounded-full border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50">Clear</button>
                      )}
                    </div>
                  </div>
                </div>
              )}
              <p className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900">Your calendar can be adjusted later from your listings.</p>
            </div>
          )}

          {step === 6 && (
            <div className="max-w-xl space-y-6">
              <Field label="Nearest beach or handover location" hint="This helps renters understand where the gear is">
                <input value={beachName} onChange={(event) => setBeachName(event.target.value)} maxLength={120} required placeholder="e.g. Ōrewa Beach" className="auth-input" />
              </Field>
              <div className="relative">
                <Field label="General area" hint="Only your general area is shown publicly, not your street address">
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-muted" aria-hidden="true">⌖</span>
                    <input
                      value={selectedLocation ? placeLabel(selectedLocation) : locationQuery}
                      onChange={(event) => {
                        setSelectedLocation(null);
                        setLocationQuery(event.target.value);
                      }}
                      onFocus={() => {
                        if (selectedLocation) {
                          setLocationQuery(placeLabel(selectedLocation));
                          setSelectedLocation(null);
                        }
                      }}
                      autoComplete="off"
                      placeholder="Search a suburb, town or city"
                      className="auth-input pl-11"
                      aria-autocomplete="list"
                      aria-expanded={suggestions.length > 0}
                    />
                    {searchingLocation && <span className="absolute inset-y-0 right-4 flex items-center text-xs font-semibold text-muted">Searching…</span>}
                  </div>
                </Field>
                {suggestions.length > 0 && (
                  <ul className="absolute left-0 right-0 top-full z-20 mt-2 max-h-60 overflow-y-auto rounded-2xl border border-line bg-white py-1 shadow-[0_12px_28px_rgba(0,37,58,0.16)]" role="listbox" aria-label="Location suggestions">
                    {suggestions.map((place, index) => (
                      <li key={`${place.display_name}-${index}`} role="option" aria-selected={false}>
                        <button type="button" onClick={() => {
                          setSelectedLocation(place);
                          setLocationQuery(placeLabel(place));
                          setSuggestions([]);
                          setLocationSearchError("");
                        }} className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[#f6f8f9]">
                          <span className="mt-0.5 text-ocean-500" aria-hidden="true">⌖</span>
                          <span>
                            <span className="block text-sm font-bold text-ocean-950">{place.name || placeLabel(place)}</span>
                            <span className="mt-0.5 block text-xs text-muted">{placeLabel(place)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {locationSearchError && <p className="mt-2 text-xs font-semibold text-red-700" role="alert">{locationSearchError}</p>}
                {!selectedLocation && locationQuery.trim().length >= 2 && !searchingLocation && !locationSearchError && suggestions.length === 0 && (
                  <p className="mt-2 text-xs text-muted">Choose an area from the suggestions to continue.</p>
                )}
              </div>
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4">
                <p className="text-sm font-extrabold text-emerald-950">Your exact address stays private</p>
                <p className="mt-1 text-xs leading-5 text-emerald-900">The general area is used to help renters discover nearby equipment. Coordinate the exact handover location with your renter.</p>
              </div>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-5">
              {publishError && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700" role="alert">{publishError}</p>
              )}
              <article className="overflow-hidden rounded-3xl border border-line bg-white shadow-sm">
                <div className="relative aspect-[16/8] overflow-hidden bg-ocean-50 sm:aspect-[16/7]">
                  {photos[0] && <img src={photos[0].preview} alt="" className="h-full w-full object-cover" />}
                  <div className="absolute inset-0 bg-gradient-to-t from-ocean-950/50 via-transparent to-transparent" />
                  <span className="absolute bottom-4 left-4 rounded-full bg-white/95 px-3 py-1.5 text-xs font-extrabold text-ocean-950">{selectedCategory?.name || "Equipment"}</span>
                  <span className="absolute bottom-4 right-4 rounded-xl bg-white px-4 py-2 text-lg font-extrabold text-ocean-950 shadow-lg">
                    {formatPrice(pricePerHour)} <span className="text-xs font-semibold text-muted">/ hr</span>
                  </span>
                </div>
                <div className="p-5 sm:p-7">
                  <h3 className="text-2xl font-extrabold tracking-tight text-ocean-950">{title || "Your listing title"}</h3>
                  <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-muted">
                    <span className="text-ocean-500" aria-hidden="true">⌖</span>
                    {selectedLocation ? placeLabel(selectedLocation) : "Your general area"}
                    {beachName && <span>· {beachName}</span>}
                  </p>
                  <p className="mt-5 whitespace-pre-line text-sm leading-6 text-ink">{description || "Your equipment description will appear here."}</p>
                  {features.length > 0 && (
                    <div className="mt-6 border-t border-line pt-5">
                      <h4 className="text-sm font-extrabold text-ocean-950">What’s included</h4>
                      <ul className="mt-3 flex flex-wrap gap-2">
                        {features.map((feature) => <li key={feature} className="rounded-full bg-[#f3f7f8] px-3 py-1.5 text-xs font-semibold text-ink">✓ {feature}</li>)}
                      </ul>
                    </div>
                  )}
                  <div className="mt-6 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
                    <ReviewDetail label="Handover" value={offersDelivery ? requiresPickup ? "Pickup or delivery" : "Delivery only" : "Pickup only"} />
                    {Number(securityDeposit) > 0 && <ReviewDetail label="Refundable security deposit" value={formatPrice(securityDeposit)} />}
                    {offersDelivery && deliveryFee && <ReviewDetail label="Delivery fee" value={formatPrice(deliveryFee)} />}
                    {offersDelivery && deliveryRadius && <ReviewDetail label="Delivery radius" value={`${deliveryRadius} km`} />}
                    <ReviewDetail label="Availability" value={availableEveryDay ? "Available every day" : `${unavailableDates.length} blocked date${unavailableDates.length === 1 ? "" : "s"}`} />
                  </div>
                  {!availableEveryDay && unavailableDates.length > 0 && (
                    <p className="mt-3 text-xs leading-5 text-muted">Blocked dates: {unavailableDates.slice(0, 5).map(formatDate).join(", ")}{unavailableDates.length > 5 ? ` and ${unavailableDates.length - 5} more` : ""}</p>
                  )}
                </div>
              </article>
              <div className="rounded-2xl border border-line bg-[#fafcfc] p-4 sm:p-5">
                <p className="text-sm font-extrabold text-ocean-950">Ready to publish?</p>
                <p className="mt-1 text-sm leading-5 text-muted">Your listing will be visible to renters, and you’ll receive booking requests here.</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  <EditStepButton label="Edit details" onClick={() => setStep(1)} />
                  <EditStepButton label="Edit photos" onClick={() => setStep(2)} />
                  <EditStepButton label="Edit pricing" onClick={() => setStep(3)} />
                  <EditStepButton label="Edit delivery" onClick={() => setStep(4)} />
                  <EditStepButton label="Edit availability" onClick={() => setStep(5)} />
                  <EditStepButton label="Edit location" onClick={() => setStep(6)} />
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-white/95 px-5 py-4 backdrop-blur sm:px-8">
          {step === 0 ? (
            <a href="/profile" className="cursor-pointer rounded-full px-4 py-2.5 text-sm font-bold text-muted no-underline transition-colors hover:bg-[#f6f8f9] hover:text-ink">Cancel</a>
          ) : (
            <button type="button" disabled={publishing} onClick={movePrevious} className="cursor-pointer rounded-full border border-line px-5 py-2.5 text-sm font-bold text-ink transition-colors hover:bg-[#f6f8f9] disabled:cursor-not-allowed disabled:opacity-50">Back</button>
          )}
          {step < steps.length - 1 ? (
            <button type="button" onClick={moveNext} className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-ocean-950 px-6 py-3 text-sm font-extrabold text-white transition-colors hover:bg-ocean-800">
              Continue <span aria-hidden="true">→</span>
            </button>
          ) : (
            <button type="submit" disabled={publishing} className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-ocean-700 px-6 py-3 text-sm font-extrabold text-white transition-colors hover:bg-ocean-800 disabled:cursor-wait disabled:opacity-60">
              {publishing ? "Publishing…" : "Publish listing"}
              {!publishing && <span aria-hidden="true">↗</span>}
            </button>
          )}
        </footer>
      </section>
    </form>
  );
}

function stepHeading(step: number): string {
  return [
    "What are you listing?",
    "Tell us about your equipment",
    "Show renters your gear",
    "Set your price",
    "How will renters get it?",
    "Set your availability",
    "Where is the equipment?",
    "Review your listing",
  ][step];
}

function CategoryIcon({ category }: { category: Category }) {
  if (category === "kayak") {
    return <Kayak className="h-8 w-8" aria-hidden="true" />;
  }

  if (category === "sup") {
    return (
      <span className="relative block h-8 w-8" aria-hidden="true">
        <PersonStanding className="absolute inset-x-0 top-0 mx-auto h-6 w-6" />
        <Waves className="absolute inset-x-0 bottom-0 mx-auto h-4 w-7" />
      </span>
    );
  }

  return <Ship className="h-8 w-8" aria-hidden="true" />;
}

function stepSubtitle(step: number): string {
  return [
    "Start with the type of water gear you want to share.",
    "Give renters the details they need to feel confident booking.",
    "Clear, well-lit photos help your listing stand out.",
    "You can always adjust your hourly price later.",
    "Choose pickup, delivery, or both.",
    "Tell renters when they can book your equipment.",
    "Share a general area, not your exact address.",
    "Check everything once more before your listing goes live.",
  ][step];
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-sm font-extrabold text-ink">{label}</label>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function ToggleCard({
  title,
  description,
  checked,
  onChange,
  symbol,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  symbol: string;
}) {
  return (
    <label className={`flex cursor-pointer items-center gap-4 rounded-2xl border p-4 transition-colors sm:p-5 ${
      checked ? "border-ocean-300 bg-ocean-50/70" : "border-line bg-white hover:bg-[#fafcfc]"
    }`}>
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-sm font-black ${
        checked ? "bg-ocean-100 text-ocean-800" : "bg-gray-100 text-muted"
      }`}>{symbol}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold text-ocean-950">{title}</span>
        <span className="mt-1 block text-xs leading-5 text-muted">{description}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-5 w-5 shrink-0 accent-ocean-700" />
    </label>
  );
}

function ReviewDetail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-muted">{label}</p>
      <p className="mt-1 text-sm font-bold capitalize text-ocean-950">{value}</p>
    </div>
  );
}

function EditStepButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="cursor-pointer flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2.5 text-left text-xs font-bold text-ink transition-colors hover:border-ocean-400 hover:bg-ocean-50">
      {label}<span className="text-ocean-600" aria-hidden="true">→</span>
    </button>
  );
}
