import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import type { User } from "firebase/auth";
import type { DocumentData, Unsubscribe } from "firebase/firestore";

type Listing = DocumentData & { id: string };
type BookingSelection = {
  listingId: string;
  date: string;
  startTime: string;
  endTime: string;
};
type BookingConfirmation = {
  reference: string;
  total: number;
  securityDeposit: number;
  deliveryOption: "pickup" | "delivery";
  deliveryAddress: string;
  paymentMethod: string;
};

const serviceFeeRate = 0.1;
const demoCardNumber = "4242424242424242";

function localDateValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : null;
}

function timeInMinutes(value: string): number | null {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-NZ", {
    style: "currency",
    currency: "NZD",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatTime(value: string): string {
  const minutes = timeInMinutes(value);
  if (minutes === null) return value;
  return new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)
    .toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })
    .replace(" am", " AM")
    .replace(" pm", " PM");
}

function formatDate(value: string): string {
  const date = parseDate(value);
  return date
    ? new Intl.DateTimeFormat("en-NZ", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date)
    : "Date unavailable";
}

function roundedCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function displayText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function validDemoExpiry(value: string): boolean {
  const match = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const now = new Date();
  return year > now.getFullYear() ||
    (year === now.getFullYear() && month >= now.getMonth() + 1);
}

function isUnavailable(listing: Listing, date: string): boolean {
  return (
    listing.availableAllDays === false &&
    Array.isArray(listing.unavailableDates) &&
    listing.unavailableDates.includes(date)
  );
}

function openLogin(): void {
  document
    .querySelector<HTMLButtonElement>('[data-auth="login"]')
    ?.click();
}

export default function BookingFlow() {
  const [selection, setSelection] = useState<BookingSelection | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [pageState, setPageState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [pageError, setPageError] = useState("");
  const [deliveryOption, setDeliveryOption] = useState<"pickup" | "delivery">(
    "pickup",
  );
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<
    "demo-visa" | "demo-mastercard" | "test-card"
  >("demo-visa");
  const [cardNumber, setCardNumber] = useState("");
  const [cardholderName, setCardholderName] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [securityCode, setSecurityCode] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [confirmation, setConfirmation] = useState<BookingConfirmation | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    let authUnsubscribe: Unsubscribe | undefined;

    void (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const nextSelection = {
          listingId: params.get("listing") || "",
          date: params.get("date") || "",
          startTime: params.get("start") || "",
          endTime: params.get("end") || "",
        };
        setSelection(nextSelection);

        if (!nextSelection.listingId) {
          setPageError("This booking link is missing its listing details.");
          setPageState("error");
          setAuthLoading(false);
          return;
        }

        const [{ auth, db }, authModule, firestore] = await Promise.all([
          import("../../lib/firebase"),
          import("firebase/auth"),
          import("firebase/firestore"),
        ]);
        if (cancelled) return;

        authUnsubscribe = authModule.onAuthStateChanged(
          auth,
          (nextUser) => {
            if (!cancelled) {
              setUser(nextUser);
              setAuthLoading(false);
            }
          },
          (error) => {
            console.error("Failed to check booking authentication:", error);
            if (!cancelled) {
              setPageError(
                "We couldn't check your account. Refresh the page to try again.",
              );
              setPageState("error");
              setAuthLoading(false);
            }
          },
        );

        const listingSnapshot = await firestore.getDoc(
          firestore.doc(db, "equipment", nextSelection.listingId),
        );
        if (cancelled) return;
        if (!listingSnapshot.exists()) {
          setPageError("This listing is no longer available.");
          setPageState("error");
          return;
        }
        setListing({ id: listingSnapshot.id, ...listingSnapshot.data() });
        setPageState("ready");
      } catch (error) {
        console.error("Failed to load booking details:", error);
        if (!cancelled) {
          setPageError(
            "We couldn't load this booking. Refresh the page to try again.",
          );
          setPageState("error");
          setAuthLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      authUnsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!listing) return;
    setDeliveryOption(
      listing.requiresPickup === false && listing.offersDelivery === true
        ? "delivery"
        : "pickup",
    );
  }, [listing]);

  const startMinutes = selection ? timeInMinutes(selection.startTime) : null;
  const endMinutes = selection ? timeInMinutes(selection.endTime) : null;
  const durationMinutes =
    startMinutes !== null && endMinutes !== null
      ? endMinutes - startMinutes
      : 0;
  const durationHours = durationMinutes > 0 ? durationMinutes / 60 : 0;
  const dateIsValid = selection ? parseDate(selection.date) !== null : false;
  const dateIsPast = selection
    ? selection.date < localDateValue(new Date())
    : true;
  const unavailable = Boolean(
    listing && selection && isUnavailable(listing, selection.date),
  );
  const listingIsAvailable = listing?.isAvailable !== false;
  const pickupAvailable = listing?.requiresPickup !== false;
  const deliveryAvailable = listing?.offersDelivery === true;
  const listingPrice = Number(listing?.pricePerHour);
  const priceIsValid = Number.isFinite(listingPrice) && listingPrice > 0;
  const rawSecurityDeposit = Number(listing?.securityDeposit ?? 0);
  const securityDepositIsValid =
    Number.isSafeInteger(rawSecurityDeposit) && rawSecurityDeposit >= 0;
  const listingSecurityDeposit = securityDepositIsValid
    ? rawSecurityDeposit
    : 0;
  const rentalTotal =
    priceIsValid
      ? roundedCurrency(listingPrice * durationHours)
      : 0;
  const serviceFee = roundedCurrency(rentalTotal * serviceFeeRate);
  const configuredDeliveryFee =
    listing?.deliveryFee === null || listing?.deliveryFee === undefined
      ? 0
      : Number(listing.deliveryFee);
  const deliveryFee =
    deliveryOption === "delivery" &&
    Number.isFinite(configuredDeliveryFee) &&
    configuredDeliveryFee >= 0
      ? configuredDeliveryFee
      : 0;
  const total = roundedCurrency(
    rentalTotal + serviceFee + deliveryFee + listingSecurityDeposit,
  );
  const scheduleValid =
    Boolean(selection) &&
    dateIsValid &&
    !dateIsPast &&
    durationMinutes > 0 &&
    !unavailable &&
    listingIsAvailable &&
    priceIsValid;
  const deliveryValid =
    (deliveryOption === "pickup" && pickupAvailable) ||
    (deliveryOption === "delivery" &&
      deliveryAvailable &&
      deliveryAddress.trim().length > 0 &&
      Number.isFinite(configuredDeliveryFee) &&
      configuredDeliveryFee >= 0);
  const paymentValid =
    paymentMethod !== "test-card" ||
    (cardNumber.replace(/\D/g, "") === demoCardNumber &&
      cardholderName.trim().length > 0 &&
      validDemoExpiry(expiryDate) &&
      /^\d{3,4}$/.test(securityCode));
  const paymentMethodLabel =
    paymentMethod === "demo-mastercard"
      ? "Demo Mastercard ending 8888"
      : paymentMethod === "test-card"
        ? `Test card ending ${cardNumber.replace(/\D/g, "").slice(-4)}`
        : "Demo Visa ending 4242";

  const deliveryDescription = useMemo(() => {
    if (!listing || deliveryOption !== "delivery") return "";
    const radius = Number(listing.deliveryRadius);
    return Number.isFinite(radius) && radius > 0
      ? `Available within ${radius} km of the listing.`
      : "The host will confirm delivery arrangements.";
  }, [deliveryOption, listing]);

  function selectDemoCard(method: "demo-visa" | "demo-mastercard") {
    setPaymentMethod(method);
    setCardNumber("");
    setCardholderName("");
    setExpiryDate("");
    setSecurityCode("");
    setActionError("");
  }

  async function submitBooking(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError("");

    if (!user) {
      openLogin();
      return;
    }
    if (!listing || !selection || !scheduleValid) {
      setActionError("Choose a valid date and time on the listing page.");
      return;
    }
    if (!securityDepositIsValid) {
      setActionError(
        "The security deposit amount on this listing is invalid. Please contact the host.",
      );
      return;
    }
    if (user.uid === listing.ownerId) {
      setActionError("You can't book your own listing.");
      return;
    }
    if (!deliveryValid) {
      setActionError(
        deliveryOption === "delivery"
          ? "Choose delivery and enter the address where the gear should be delivered."
          : "This listing doesn't offer the selected handover option.",
      );
      return;
    }
    if (!paymentValid) {
      setActionError(
        "Use the demo card number shown below and complete the sample card details.",
      );
      return;
    }
    if (!termsAccepted) {
      setActionError("Please agree to the rental and cancellation terms.");
      return;
    }
    if (
      !Number.isFinite(configuredDeliveryFee) ||
      configuredDeliveryFee < 0
    ) {
      setActionError("The delivery fee on this listing is invalid.");
      return;
    }

    setSubmitting(true);
    try {
      const [{ db }, firestore] = await Promise.all([
        import("../../lib/firebase"),
        import("firebase/firestore"),
      ]);
      const latestListingSnapshot = await firestore.getDoc(
        firestore.doc(db, "equipment", listing.id),
      );
      if (!latestListingSnapshot.exists()) {
        setActionError("This listing is no longer available.");
        return;
      }

      const latestListing: Listing = {
        ...latestListingSnapshot.data(),
        id: latestListingSnapshot.id,
      };
      const latestSecurityDeposit = Number(
        latestListing.securityDeposit ?? 0,
      );
      if (
        !Number.isSafeInteger(latestSecurityDeposit) ||
        latestSecurityDeposit < 0
      ) {
        setActionError(
          "The security deposit amount on this listing is invalid. Please contact the host.",
        );
        return;
      }
      const listingDetailsChanged =
        Number(latestListing.pricePerHour) !== Number(listing.pricePerHour) ||
        latestSecurityDeposit !== listingSecurityDeposit ||
        Number(latestListing.deliveryFee || 0) !==
          Number(listing.deliveryFee || 0) ||
        latestListing.offersDelivery !== listing.offersDelivery ||
        latestListing.requiresPickup !== listing.requiresPickup;
      if (listingDetailsChanged) {
        setListing(latestListing);
        setActionError(
          "The listing details have changed. Review the updated total and try again.",
        );
        return;
      }
      if (
        latestListing.isAvailable === false ||
        isUnavailable(latestListing, selection.date)
      ) {
        setActionError(
          "This listing is no longer available for the selected date.",
        );
        return;
      }

      const date = parseDate(selection.date);
      if (!date) {
        setActionError("Choose a valid date on the listing page.");
        return;
      }
      const start = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        Math.floor((startMinutes ?? 0) / 60),
        (startMinutes ?? 0) % 60,
      );
      const rentalAmount = roundedCurrency(
        Number(latestListing.pricePerHour) * durationHours,
      );
      const serviceAmount = roundedCurrency(rentalAmount * serviceFeeRate);
      const deliveryAmount =
        deliveryOption === "delivery"
          ? Number(latestListing.deliveryFee || 0)
          : 0;
      const requestTotal = roundedCurrency(
        rentalAmount + serviceAmount + deliveryAmount + latestSecurityDeposit,
      );
      const userSnapshot = await firestore.getDoc(
        firestore.doc(db, "users", user.uid),
      );
      const userData = userSnapshot.data();
      const renterName =
        displayText(userData?.name, "") ||
        user.displayName ||
        user.email?.split("@")[0] ||
        "Paddlme member";
      const bookingRef = firestore.doc(
        firestore.collection(db, "bookings"),
      );
      const reference = `BK-${bookingRef.id.slice(0, 8).toUpperCase()}`;

      await firestore.setDoc(bookingRef, {
        equipmentId: latestListing.id,
        equipmentTitle: displayText(latestListing.title, "Water sports gear"),
        equipmentImageUrl:
          Array.isArray(latestListing.imageUrls) &&
          typeof latestListing.imageUrls[0] === "string"
            ? latestListing.imageUrls[0]
            : "",
        ownerId: latestListing.ownerId,
        ownerName: displayText(latestListing.ownerName, "Paddlme host"),
        renterId: user.uid,
        renterName,
        startDate: firestore.Timestamp.fromDate(date),
        endDate: firestore.Timestamp.fromDate(date),
        startTime: selection.startTime,
        endTime: selection.endTime,
        totalHours: durationHours,
        rentalPrice: rentalAmount,
        serviceFee: serviceAmount,
        deliveryFee: deliveryAmount,
        securityDeposit: latestSecurityDeposit,
        totalPrice: requestTotal,
        status: "pending",
        deliveryOption,
        deliveryAddress:
          deliveryOption === "delivery" ? deliveryAddress.trim() : null,
        bookingReference: reference,
        bookingDate: firestore.serverTimestamp(),
        startDateTimeUtc: firestore.Timestamp.fromDate(start),
        renterReviewed: false,
        ownerReviewed: false,
        termsAccepted: true,
        termsAcceptedAt: firestore.serverTimestamp(),
      });

      setConfirmation({
        reference,
        total: requestTotal,
        securityDeposit: latestSecurityDeposit,
        deliveryOption,
        deliveryAddress: deliveryOption === "delivery" ? deliveryAddress.trim() : "",
        paymentMethod: paymentMethodLabel,
      });
      setCardNumber("");
      setCardholderName("");
      setExpiryDate("");
      setSecurityCode("");
    } catch (error) {
      console.error("Failed to submit booking request:", error);
      setActionError(
        "We couldn't send your booking request. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (pageState === "loading" || authLoading) {
    return (
      <div className="mx-auto max-w-[980px] animate-pulse space-y-5">
        <div className="h-8 w-64 rounded-lg bg-gray-200" />
        <div className="grid gap-6 lg:grid-cols-[1.4fr_0.8fr]">
          <div className="h-[460px] rounded-3xl bg-gray-200" />
          <div className="h-72 rounded-3xl bg-gray-200" />
        </div>
      </div>
    );
  }

  if (pageState === "error" || !listing || !selection) {
    return (
      <section className="mx-auto max-w-[720px] rounded-3xl border border-line bg-white p-8 text-center shadow-sm sm:p-12">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-700">
          <svg
            className="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M12 8v4m0 4h.01M10.3 3.9 1.8 18.5A1.7 1.7 0 0 0 3.3 21h17.4a1.7 1.7 0 0 0 1.5-2.5L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          </svg>
        </span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ocean-950">
          Booking details unavailable
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
          {pageError || "Return to the listing and choose a date and time again."}
        </p>
        <a
          href={selection?.listingId ? `/listing/${selection.listingId}` : "/browse"}
          className="mt-6 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-ocean-950 px-6 text-sm font-bold text-white no-underline transition hover:bg-ocean-800"
        >
          {selection?.listingId ? "Back to listing" : "Browse gear"}
        </a>
      </section>
    );
  }

  if (confirmation) {
    return (
      <section className="mx-auto max-w-[760px] overflow-hidden rounded-3xl border border-line bg-white shadow-[0_20px_60px_rgba(0,37,58,0.1)]">
        <div className="relative overflow-hidden bg-ocean-950 px-6 py-10 text-white sm:px-10 sm:py-12">
          <div className="absolute -right-10 -top-20 h-64 w-64 rounded-full border border-white/10" />
          <div className="absolute -right-1 -top-11 h-44 w-44 rounded-full border border-white/10" />
          <span className="relative grid h-12 w-12 place-items-center rounded-full bg-white/15 ring-1 ring-white/30">
            <svg
              className="h-6 w-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M5 12.5 9.5 17 19 7" />
            </svg>
          </span>
          <p className="relative mt-5 text-xs font-bold uppercase tracking-[0.18em] text-white/65">
            Request sent
          </p>
          <h1 className="relative mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
            You're one step closer to the water.
          </h1>
          <p className="relative mt-3 max-w-lg text-sm leading-6 text-white/75">
            Your request is with {displayText(listing.ownerName, "the host")}.
            You can follow its status from your profile.
          </p>
        </div>
        <div className="p-6 sm:p-9">
          <div className="flex items-center gap-4 border-b border-line pb-6">
            <img
              src={
                Array.isArray(listing.imageUrls) && listing.imageUrls[0]
                  ? listing.imageUrls[0]
                  : "/kayaking.webp"
              }
              alt=""
              className="h-20 w-24 rounded-2xl object-cover"
            />
            <div className="min-w-0">
              <h2 className="truncate text-lg font-extrabold text-ocean-950">
                {displayText(listing.title, "Water sports gear")}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {formatDate(selection.date)}
              </p>
              <p className="text-sm text-muted">
                {formatTime(selection.startTime)} – {formatTime(selection.endTime)}
              </p>
            </div>
          </div>
          <dl className="grid gap-4 py-6 sm:grid-cols-3">
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-muted">
                Booking reference
              </dt>
              <dd className="mt-1 font-extrabold tracking-wide text-ocean-950">
                {confirmation.reference}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-muted">
                Request total
              </dt>
              <dd className="mt-1 font-extrabold text-ocean-950">
                {formatCurrency(confirmation.total)}
              </dd>
            </div>
            {confirmation.securityDeposit > 0 && (
              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-muted">
                  Includes refundable deposit
                </dt>
                <dd className="mt-1 font-extrabold text-ocean-950">
                  {formatCurrency(confirmation.securityDeposit)}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-muted">
                Handover
              </dt>
              <dd className="mt-1 font-extrabold text-ocean-950">
                {confirmation.deliveryOption === "delivery"
                  ? `Delivery · ${confirmation.deliveryAddress}`
                  : "Pickup"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-muted">
                Payment method · demo
              </dt>
              <dd className="mt-1 font-extrabold text-ocean-950">
                {confirmation.paymentMethod}
              </dd>
            </div>
          </dl>
          <p className="rounded-2xl bg-[#f5f8f8] px-4 py-3 text-sm leading-6 text-muted">
            This checkout is a prototype: no payment was processed, and card
            details were not sent or saved. No security deposit was charged or
            held. Your booking request is with the host.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a
              href="/profile"
              className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-full bg-accent px-6 text-sm font-extrabold text-white no-underline transition hover:brightness-95"
            >
              View my bookings
            </a>
            <a
              href="/browse"
              className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-full border border-line bg-white px-6 text-sm font-extrabold text-ocean-950 no-underline transition hover:bg-[#f8f9fa]"
            >
              Keep browsing
            </a>
          </div>
        </div>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="mx-auto max-w-[720px] rounded-3xl border border-line bg-white p-8 text-center shadow-sm sm:p-12">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-ocean-50 text-ocean-700">
          <svg
            className="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
          </svg>
        </span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ocean-950">
          Sign in to request this booking
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
          Your selected date and time are saved here. Sign in or create an
          account to send your request to the host.
        </p>
        <button
          type="button"
          onClick={openLogin}
          className="mt-6 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-accent px-6 text-sm font-extrabold text-white transition hover:brightness-95"
        >
          Sign in or create account
        </button>
        <a
          href={`/listing/${listing.id}`}
          className="mt-4 block cursor-pointer text-sm font-bold text-ocean-700 underline underline-offset-4"
        >
          Back to listing
        </a>
      </section>
    );
  }

  if (user.uid === listing.ownerId) {
    return (
      <section className="mx-auto max-w-[720px] rounded-3xl border border-line bg-white p-8 text-center shadow-sm sm:p-12">
        <h1 className="text-2xl font-extrabold tracking-tight text-ocean-950">
          This is your listing
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          You can't send a booking request for gear you host.
        </p>
        <a
          href={`/listing/${listing.id}`}
          className="mt-6 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-ocean-950 px-6 text-sm font-bold text-white no-underline"
        >
          Return to listing
        </a>
      </section>
    );
  }

  const bookingDate = parseDate(selection.date);
  const invalidDelivery =
    deliveryOption === "delivery" &&
    (!Number.isFinite(configuredDeliveryFee) || configuredDeliveryFee < 0);

  return (
    <div className="mx-auto max-w-[1040px]">
      <a
        href={`/listing/${listing.id}`}
        className="mb-5 inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-muted no-underline transition hover:text-ocean-950"
      >
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M19 12H5m7 7-7-7 7-7" />
        </svg>
        Back to listing
      </a>

      <header className="mb-7">
        <h1 className="mt-1 text-[30px] font-extrabold tracking-[-0.03em] text-ocean-950 sm:text-4xl">
          Booking summary
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Check your rental details, choose collection or drop-off, then send
          your request to the host.
        </p>
      </header>

      <form
        onSubmit={submitBooking}
        className="grid items-start gap-6 lg:grid-cols-[1.35fr_0.8fr]"
      >
        <div className="space-y-5">
          <section className="overflow-hidden rounded-3xl border border-line bg-white shadow-sm">
            <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
              <img
                src={
                  Array.isArray(listing.imageUrls) && listing.imageUrls[0]
                    ? listing.imageUrls[0]
                    : "/kayaking.webp"
                }
                alt=""
                className="h-40 w-full rounded-2xl object-cover sm:h-28 sm:w-36"
              />
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ocean-500">
                  {displayText(listing.category, "Water sports gear")}
                </p>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight text-ocean-950">
                  {displayText(listing.title, "Water sports gear")}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {displayText(listing.location, "New Zealand")}
                </p>
                <p className="mt-2 text-sm font-bold text-ocean-950">
                  {formatCurrency(listingPrice)}{" "}
                  <span className="font-medium text-muted">/ hour</span>
                </p>
              </div>
            </div>
            <div className="grid gap-4 border-t border-line bg-[#fbfcfc] px-5 py-4 sm:grid-cols-3 sm:px-6">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                  Rental date
                </p>
                <p className="mt-1 text-sm font-extrabold text-ocean-950">
                  {bookingDate ? formatDate(selection.date) : "Date unavailable"}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                  Time
                </p>
                <p className="mt-1 text-sm font-extrabold text-ocean-950">
                  {formatTime(selection.startTime)} – {formatTime(selection.endTime)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                  Duration
                </p>
                <p className="mt-1 text-sm font-extrabold text-ocean-950">
                  {durationHours > 0
                    ? `${durationHours.toLocaleString("en-NZ")} hours`
                    : "Check selected times"}
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-3xl border border-line bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ocean-500">
                  Handover
                </p>
                <h2 className="mt-1 text-lg font-extrabold text-ocean-950">
                  How would you like to receive the gear?
                </h2>
              </div>
              <span className="hidden h-10 w-10 place-items-center rounded-full bg-ocean-50 text-ocean-700 sm:grid">
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M3 7h11v10H3zM14 10h4l3 3v4h-7zM7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
                </svg>
              </span>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {pickupAvailable && (
                <button
                  type="button"
                  aria-pressed={deliveryOption === "pickup"}
                  onClick={() => {
                    setDeliveryOption("pickup");
                    setActionError("");
                  }}
                  className={`cursor-pointer rounded-2xl border p-4 text-left transition ${
                    deliveryOption === "pickup"
                      ? "border-ocean-700 bg-ocean-50/70 ring-1 ring-ocean-700"
                      : "border-line bg-white hover:border-ocean-300"
                  }`}
                >
                  <span className="flex items-center justify-between">
                    <span className="font-extrabold text-ocean-950">Pickup</span>
                    <span className="text-xs font-extrabold text-emerald-700">
                      Free
                    </span>
                  </span>
                  <span className="mt-1 block text-xs leading-5 text-muted">
                    Collect from {displayText(listing.location, "the host")}.
                  </span>
                </button>
              )}
              {deliveryAvailable && (
                <button
                  type="button"
                  aria-pressed={deliveryOption === "delivery"}
                  onClick={() => {
                    setDeliveryOption("delivery");
                    setActionError("");
                  }}
                  className={`cursor-pointer rounded-2xl border p-4 text-left transition ${
                    deliveryOption === "delivery"
                      ? "border-ocean-700 bg-ocean-50/70 ring-1 ring-ocean-700"
                      : "border-line bg-white hover:border-ocean-300"
                  }`}
                >
                  <span className="flex items-center justify-between">
                    <span className="font-extrabold text-ocean-950">Delivery</span>
                    <span className="text-xs font-extrabold text-ocean-700">
                      {formatCurrency(
                        Number.isFinite(configuredDeliveryFee) &&
                          configuredDeliveryFee >= 0
                          ? configuredDeliveryFee
                          : 0,
                      )}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs leading-5 text-muted">
                    {deliveryDescription}
                  </span>
                </button>
              )}
            </div>
            {deliveryOption === "delivery" && deliveryAvailable && (
              <label className="mt-4 block cursor-pointer">
                <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ocean-950">
                  Delivery address
                </span>
                <input
                  type="text"
                  autoComplete="street-address"
                  value={deliveryAddress}
                  onChange={(event) => {
                    setDeliveryAddress(event.target.value);
                    setActionError("");
                  }}
                  placeholder="Street address, suburb and city"
                  className="h-12 w-full rounded-xl border border-line bg-white px-4 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/10"
                  required
                />
              </label>
            )}
            {!pickupAvailable && !deliveryAvailable && (
              <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                This listing has no available handover option. Please contact
                the host before booking.
              </p>
            )}
          </section>

          <section className="rounded-3xl border border-line bg-white p-5 shadow-sm sm:p-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ocean-500">
                Payment method
              </p>
              <h2 className="mt-1 text-lg font-extrabold text-ocean-950">
                Choose a demo card
              </h2>
              <p className="mt-1 text-sm leading-6 text-muted">
                Payment processing is not connected yet. These options are for
                previewing the checkout flow only.
              </p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {([
                { id: "demo-visa", brand: "Demo Visa", lastFour: "4242" },
                {
                  id: "demo-mastercard",
                  brand: "Demo Mastercard",
                  lastFour: "8888",
                },
              ] as const).map((card) => (
                <button
                  key={card.id}
                  type="button"
                  aria-pressed={paymentMethod === card.id}
                  onClick={() => {
                    selectDemoCard(card.id);
                  }}
                  className={`cursor-pointer rounded-2xl border p-4 text-left transition ${
                    paymentMethod === card.id
                      ? "border-ocean-700 bg-ocean-50/70 ring-1 ring-ocean-700"
                      : "border-line bg-white hover:border-ocean-300"
                  }`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="font-extrabold text-ocean-950">{card.brand}</span>
                    <span className="rounded-full bg-ocean-100 px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide text-ocean-800">
                      Sample
                    </span>
                  </span>
                  <span className="mt-2 block text-sm font-semibold text-muted">
                    •••• {card.lastFour}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                if (paymentMethod === "test-card") {
                  selectDemoCard("demo-visa");
                } else {
                  setPaymentMethod("test-card");
                  setActionError("");
                }
              }}
              className="mt-4 cursor-pointer text-sm font-bold text-ocean-700 underline decoration-ocean-300 underline-offset-4 hover:text-ocean-950"
            >
              {paymentMethod === "test-card"
                ? "Use a sample card instead"
                : "Add a test card"}
            </button>

            {paymentMethod === "test-card" && (
              <div className="mt-4 grid gap-4 rounded-2xl border border-line bg-[#fbfcfc] p-4 sm:grid-cols-2">
                <label className="block cursor-pointer sm:col-span-2">
                  <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ocean-950">
                    Test card number
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={cardNumber}
                    required
                    maxLength={19}
                    onChange={(event) => {
                      const digits = event.target.value.replace(/\D/g, "").slice(0, 16);
                      setCardNumber(digits.replace(/(\d{4})(?=\d)/g, "$1 "));
                      setActionError("");
                    }}
                    placeholder="4242 4242 4242 4242"
                    className="h-12 w-full rounded-xl border border-line bg-white px-4 text-sm text-ink outline-none transition focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/10"
                  />
                </label>
                <label className="block cursor-pointer sm:col-span-2">
                  <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ocean-950">
                    Cardholder name
                  </span>
                  <input
                    type="text"
                    autoComplete="off"
                    value={cardholderName}
                    required
                    maxLength={80}
                    onChange={(event) => {
                      setCardholderName(event.target.value);
                      setActionError("");
                    }}
                    placeholder="Demo User"
                    className="h-12 w-full rounded-xl border border-line bg-white px-4 text-sm text-ink outline-none transition focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/10"
                  />
                </label>
                <label className="block cursor-pointer">
                  <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ocean-950">
                    Expiry date
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={expiryDate}
                    required
                    maxLength={5}
                    onChange={(event) => {
                      const digits = event.target.value.replace(/\D/g, "").slice(0, 4);
                      setExpiryDate(
                        digits.length > 2
                          ? `${digits.slice(0, 2)}/${digits.slice(2)}`
                          : digits,
                      );
                      setActionError("");
                    }}
                    placeholder="MM/YY"
                    className="h-12 w-full rounded-xl border border-line bg-white px-4 text-sm text-ink outline-none transition focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/10"
                  />
                </label>
                <label className="block cursor-pointer">
                  <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ocean-950">
                    Security code
                  </span>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={securityCode}
                    required
                    maxLength={4}
                    onChange={(event) => {
                      setSecurityCode(event.target.value.replace(/\D/g, "").slice(0, 4));
                      setActionError("");
                    }}
                    placeholder="123"
                    className="h-12 w-full rounded-xl border border-line bg-white px-4 text-sm text-ink outline-none transition focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/10"
                  />
                </label>
                <p className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
                  Demo only: use card number 4242 4242 4242 4242 with any future
                  expiry and 3-4 digit code. Do not enter real card details.
                </p>
              </div>
            )}

            <p className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900">
              No real payment is processed. Test card details stay in this page
              only and are discarded; they are never sent to or saved by Paddlme.
            </p>
          </section>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(event) => {
                setTermsAccepted(event.target.checked);
                setActionError("");
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#0c637b]"
            />
            <span className="text-sm leading-6 text-ink/80">
              I agree to the rental and cancellation terms and will follow the
              host's handover instructions.
            </span>
          </label>
        </div>

        <aside className="lg:sticky lg:top-28">
          <section className="rounded-3xl border border-line bg-white p-5 shadow-[0_14px_38px_rgba(0,37,58,0.08)] sm:p-6">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ocean-500">
              Price breakdown
            </p>
            <h2 className="mt-1 text-xl font-extrabold text-ocean-950">
              Your request total
            </h2>
            <div className="mt-5 space-y-3 border-b border-line pb-5 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-muted">
                  Rental · {durationHours > 0 ? `${durationHours}h` : "—"}
                </span>
                <span className="font-bold text-ink">
                  {formatCurrency(rentalTotal)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted">Service fee (10%)</span>
                <span className="font-bold text-ink">
                  {formatCurrency(serviceFee)}
                </span>
              </div>
              {listingSecurityDeposit > 0 && (
                <div className="flex justify-between gap-4">
                  <span className="text-muted">Refundable security deposit</span>
                  <span className="font-bold text-ink">
                    {formatCurrency(listingSecurityDeposit)}
                  </span>
                </div>
              )}
              {deliveryOption === "delivery" && (
                <div className="flex justify-between gap-4">
                  <span className="text-muted">Delivery</span>
                  <span className="font-bold text-ink">
                    {formatCurrency(deliveryFee)}
                  </span>
                </div>
              )}
            </div>
            <div className="flex items-end justify-between gap-4 py-5">
              <span className="font-extrabold text-ocean-950">Total</span>
              <span className="text-2xl font-extrabold tracking-tight text-ocean-950">
                {formatCurrency(total)}
              </span>
            </div>
            {actionError && (
              <p
                role="alert"
                className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-5 text-red-800"
              >
                {actionError}
              </p>
            )}
            {!scheduleValid && (
              <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-800">
                {!listingIsAvailable
                  ? "This listing is not accepting booking requests."
                  : !priceIsValid
                    ? "The listing price is invalid. Please contact the host."
                    : unavailable
                  ? "The host has blocked this date. Choose another date from the listing."
                  : dateIsPast
                    ? "This date has already passed. Choose a future date from the listing."
                    : "The selected date or time is invalid. Return to the listing and choose another."}
              </p>
            )}
            {!securityDepositIsValid && (
              <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-800">
                The security deposit amount is invalid. Please contact the host.
              </p>
            )}
            {invalidDelivery && (
              <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-800">
                The delivery fee is invalid. Please contact the host.
              </p>
            )}
            <button
              type="submit"
              disabled={
                submitting ||
                !scheduleValid ||
                !securityDepositIsValid ||
                !deliveryValid ||
                !paymentValid ||
                !termsAccepted ||
                invalidDelivery
              }
              className="cursor-pointer inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(241,106,65,0.2)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Sending request…
                </>
              ) : (
                "Complete demo checkout & send request"
              )}
            </button>
            <p className="mt-3 text-center text-xs leading-5 text-muted">
              Demo only · no payment or deposit hold will be processed.
            </p>
          </section>
        </aside>
      </form>
    </div>
  );
}
