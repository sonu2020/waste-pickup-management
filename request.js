// ==================================================
// CLEAN DISTRICT - PICKUP REQUEST
// Interactive waste-category + bag-pricing selector
// with quantity stepper, live subtotal and cart.
// ==================================================

import { api } from "./api.js";

// ---------- Configuration ----------

// Replace this with your real WhatsApp business number.
// Format: country code + 10-digit number, without + or spaces.
const BUSINESS_NUMBER = "919876543210";

// Category display metadata. `key` matches the value submitted to the
// backend as the service / waste_type (kept compatible with existing data).
const CATEGORIES = [
  {
    key: "Dry Waste",
    label: "Dry waste",
    eyebrow: "DRY WASTE PRICING",
    heading: "Dry Waste",
  },
  {
    key: "Wet Waste",
    label: "Wet waste",
    eyebrow: "WET WASTE PRICING",
    heading: "Wet Waste",
  },
  {
    key: "Mixed Waste",
    label: "Mixed waste",
    eyebrow: "MIXED WASTE PRICING",
    heading: "Mixed Waste",
  },
  {
    key: "Bulk Waste",
    label: "Bulk / Other Waste",
    eyebrow: "BULK / OTHER WASTE PRICING",
    heading: "Bulk / Other Waste",
  },
];

// Bag-size pricing per category.
// - Dry Waste uses the explicit three-tier pricing requested.
// - Wet / Mixed / Bulk reuse the existing base prices from the project
//   (request.html service options + backend db.js waste_categories seed:
//   Dry 49, Wet 49, Mixed 59, Bulk 299). No new prices were invented.
// Add or edit tiers here to configure more bag sizes per category.
const CATEGORY_PRICING = {
  "Dry Waste": [
    { label: "Small & Medium Bag", price: 49 },
    { label: "Large Bag", price: 59 },
    { label: "Extra-large Bag", price: 79 },
  ],
  "Wet Waste": [{ label: "Standard Bag", price: 49 }],
  "Mixed Waste": [{ label: "Standard Bag", price: 59 }],
  "Bulk Waste": [{ label: "Standard Item", price: 299 }],
};

// ---------- Page Elements ----------

const form = document.getElementById("pickupForm");
const serviceBox = document.getElementById("service");
const priceBox = document.getElementById("price");
const dateBox = document.getElementById("date");
const successBox = document.getElementById("success");
const newIdBox = document.getElementById("newId");
const waLink = document.getElementById("waLink");

const categoryPills = document.getElementById("categoryPills");
const pricingEyebrow = document.getElementById("pricingEyebrow");
const pricingHeading = document.getElementById("pricingHeading");
const bagOptions = document.getElementById("bagOptions");
const qtyMinus = document.getElementById("qtyMinus");
const qtyPlus = document.getElementById("qtyPlus");
const qtyValue = document.getElementById("qtyValue");
const subtotalLabel = document.getElementById("subtotalLabel");
const subtotalValue = document.getElementById("subtotalValue");
const addToCartBtn = document.getElementById("addToCart");
const bagBack = document.getElementById("bagBack");
const cartSummary = document.getElementById("cartSummary");
const cartList = document.getElementById("cartList");
const cartTotal = document.getElementById("cartTotal");
const cartFeedback = document.getElementById("cartFeedback");

// ---------- State ----------

let activeCategory = "Dry Waste";
let selectedBagIndex = 0;
let bagCount = 1;
let cart = [];

// Stop if this script is loaded on a page without the pickup form
if (form && serviceBox && priceBox && dateBox && bagOptions) {
  initializePickupForm();
}

// ---------- Initialize ----------

function initializePickupForm() {
  // Do not allow users to select a past date
  dateBox.min = window.todayString();

  // Read selected service from the URL (preserve existing deep-link behaviour)
  const params = new URLSearchParams(window.location.search);
  const chosenService = params.get("service");
  if (chosenService && CATEGORY_PRICING[chosenService]) {
    activeCategory = chosenService;
  }
  if (serviceBox) serviceBox.value = activeCategory;

  renderCategoryPills();
  renderBagOptions();
  updatePricingCard();
  updateSubtotal();
  renderCart();

  if (categoryPills) {
    categoryPills.addEventListener("click", handlePillClick);
  }
  if (bagOptions) {
    bagOptions.addEventListener("click", handleBagClick);
  }
  if (qtyMinus) qtyMinus.addEventListener("click", () => changeQuantity(-1));
  if (qtyPlus) qtyPlus.addEventListener("click", () => changeQuantity(1));
  if (addToCartBtn) addToCartBtn.addEventListener("click", addToCart);
  if (bagBack) bagBack.addEventListener("click", resetCategorySelection);
  if (cartList) cartList.addEventListener("click", handleCartClick);

  form.addEventListener("submit", handleBooking);
}

// ---------- Category pills ----------

function renderCategoryPills() {
  if (!categoryPills) return;
  categoryPills.querySelectorAll(".category-pill").forEach((pill) => {
    const isActive = pill.dataset.category === activeCategory;
    pill.classList.toggle("is-active", isActive);
    pill.setAttribute("aria-selected", isActive ? "true" : "false");
  });
}

function handlePillClick(event) {
  const pill = event.target.closest(".category-pill");
  if (!pill) return;
  selectCategory(pill.dataset.category);
}

function selectCategory(category) {
  if (!CATEGORY_PRICING[category]) return;
  activeCategory = category;
  selectedBagIndex = 0;
  if (serviceBox) serviceBox.value = category;
  renderCategoryPills();
  renderBagOptions();
  updatePricingCard();
  updateSubtotal();
}

// ---------- Bag size options ----------

function renderBagOptions() {
  if (!bagOptions) return;
  const options = getActiveOptions();
  bagOptions.innerHTML = "";

  options.forEach((option, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bag-option";
    button.dataset.index = String(index);
    button.setAttribute("role", "radio");
    const isSelected = index === selectedBagIndex;
    button.classList.toggle("is-selected", isSelected);
    button.setAttribute("aria-checked", isSelected ? "true" : "false");

    const name = document.createElement("span");
    name.className = "bag-option-name";
    name.textContent = option.label;

    const price = document.createElement("span");
    price.className = "bag-option-price";
    price.textContent = formatRupees(option.price);

    button.appendChild(name);
    button.appendChild(price);
    bagOptions.appendChild(button);
  });
}

function handleBagClick(event) {
  const option = event.target.closest(".bag-option");
  if (!option) return;
  const index = Number(option.dataset.index);
  if (Number.isNaN(index)) return;
  selectedBagIndex = index;
  renderBagOptions();
  updateSubtotal();
}

// ---------- Pricing card ----------

function updatePricingCard() {
  const meta = CATEGORIES.find((c) => c.key === activeCategory);
  if (meta) {
    if (pricingEyebrow) pricingEyebrow.textContent = meta.eyebrow;
    if (pricingHeading) pricingHeading.textContent = meta.heading;
  }
}

// ---------- Quantity ----------

function changeQuantity(delta) {
  const next = bagCount + delta;
  bagCount = Math.max(1, next);
  updateSubtotal();
}

function updateSubtotal() {
  const options = getActiveOptions();
  const selected = options[selectedBagIndex] || options[0];
  const unitPrice = selected ? selected.price : 0;
  const subtotal = unitPrice * bagCount;

  if (qtyValue) qtyValue.textContent = String(bagCount);
  if (qtyMinus) qtyMinus.disabled = bagCount <= 1;

  if (subtotalLabel) {
    subtotalLabel.textContent = "Subtotal \u00B7 " + bagCount + " " + (bagCount === 1 ? "bag" : "bags");
  }
  if (subtotalValue) subtotalValue.textContent = formatRupees(subtotal);

  // Keep the legacy "Estimated price" box in sync with the current selection
  if (priceBox) priceBox.textContent = formatRupees(subtotal);
}

// ---------- Cart ----------

function addToCart() {
  clearCartFeedback();
  const options = getActiveOptions();
  const selected = options[selectedBagIndex] || options[0];

  if (!selected || !Number.isFinite(selected.price) || selected.price <= 0) {
    showCartFeedback("Please select a valid bag size before adding to cart.");
    return;
  }
  if (!Number.isInteger(bagCount) || bagCount < 1) {
    showCartFeedback("Please choose at least one bag.");
    return;
  }

  const subtotal = selected.price * bagCount;
  const item = {
    category: activeCategory,
    bagSize: selected.label,
    unitPrice: selected.price,
    quantity: bagCount,
    subtotal,
  };

  cart.push(item);
  renderCart();
  showCartFeedback(
    item.quantity +
      " " +
      (item.quantity === 1 ? "bag" : "bags") +
      " of " +
      item.bagSize +
      " added to your cart.",
  );
}

function handleCartClick(event) {
  const removeBtn = event.target.closest(".cart-remove");
  if (!removeBtn) return;
  const index = Number(removeBtn.dataset.index);
  if (Number.isNaN(index)) return;
  cart.splice(index, 1);
  clearCartFeedback();
  renderCart();
}

function renderCart() {
  if (!cartSummary || !cartList) return;

  if (cart.length === 0) {
    cartSummary.hidden = true;
    cartList.innerHTML = "";
    if (cartTotal) cartTotal.textContent = formatRupees(0);
    updatePriceBox();
    return;
  }

  cartSummary.hidden = false;
  cartList.innerHTML = "";

  let total = 0;
  cart.forEach((item, index) => {
    total += item.subtotal;

    const li = document.createElement("li");
    li.className = "cart-item";

    const info = document.createElement("div");
    info.className = "cart-item-info";

    const title = document.createElement("strong");
    title.textContent = item.category;

    const detail = document.createElement("span");
    detail.textContent =
      item.bagSize + " \u00D7 " + item.quantity + " \u00B7 " + formatRupees(item.unitPrice) + " each";

    info.appendChild(title);
    info.appendChild(detail);

    const end = document.createElement("div");
    end.className = "cart-item-end";

    const amount = document.createElement("b");
    amount.textContent = formatRupees(item.subtotal);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "cart-remove";
    remove.dataset.index = String(index);
    remove.setAttribute("aria-label", "Remove " + item.category + " from cart");
    remove.textContent = "\u00D7";

    end.appendChild(amount);
    end.appendChild(remove);

    li.appendChild(info);
    li.appendChild(end);
    cartList.appendChild(li);
  });

  if (cartTotal) cartTotal.textContent = formatRupees(total);
  updatePriceBox();
}

function updatePriceBox() {
  if (!priceBox) return;
  if (cart.length > 0) {
    const total = cart.reduce((sum, item) => sum + item.subtotal, 0);
    priceBox.textContent = formatRupees(total);
  } else {
    updateSubtotal();
  }
}

function clearCartFeedback() {
  if (!cartFeedback) return;
  cartFeedback.hidden = true;
  cartFeedback.textContent = "";
}

function showCartFeedback(message) {
  if (!cartFeedback) return;
  cartFeedback.textContent = message;
  cartFeedback.hidden = false;
}

function resetCategorySelection() {
  // Reset only the category/bag/quantity selection.
  // Existing cart items and other booking fields are preserved.
  activeCategory = "Dry Waste";
  selectedBagIndex = 0;
  bagCount = 1;
  if (serviceBox) serviceBox.value = activeCategory;
  clearCartFeedback();
  renderCategoryPills();
  renderBagOptions();
  updatePricingCard();
  updateSubtotal();
}

// ---------- Helpers ----------

function getActiveOptions() {
  return CATEGORY_PRICING[activeCategory] || [];
}

function formatRupees(amount) {
  const value = Number(amount) || 0;
  return "\u20B9" + value.toLocaleString("en-IN");
}

// ---------- Error Message ----------

function showFormError(message) {
  let errorBox = document.getElementById("bookingError");

  if (!errorBox) {
    errorBox = document.createElement("p");
    errorBox.id = "bookingError";
    errorBox.className = "error-msg";
    errorBox.setAttribute("role", "alert");

    form.prepend(errorBox);
  }

  errorBox.textContent = message;
  errorBox.hidden = false;
}

function clearFormError() {
  const errorBox = document.getElementById("bookingError");

  if (errorBox) {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }
}

// ---------- Submit Booking ----------

async function handleBooking(event) {
  event.preventDefault();
  clearFormError();

  // Browser validation
  if (!form.reportValidity()) {
    return;
  }

  const name = document.getElementById("name").value.trim();
  const phone = document.getElementById("phone").value.trim();
  const address = document.getElementById("address").value.trim();
  const area = document.getElementById("area").value.trim();
  const date = dateBox.value;
  const slot = document.getElementById("slot").value;
  const notes = document.getElementById("notes").value.trim();

  if (!/^[0-9]{10}$/.test(phone)) {
    showFormError("Please enter a valid 10-digit phone number.");
    return;
  }

  if (date < window.todayString()) {
    showFormError("Please select today or a future pickup date.");
    return;
  }

  // Build the order from the cart. If the cart is empty, fall back to the
  // current selector so the original single-item booking path still works.
  const orderItems = cart.length > 0 ? cart : [currentSelectionItem()];
  const validItems = orderItems.filter(
    (item) => item && item.category && Number.isFinite(item.unitPrice) && item.unitPrice > 0 && item.quantity >= 1,
  );

  if (validItems.length === 0) {
    showFormError("Please add at least one item to your cart before confirming.");
    return;
  }

  const totalPrice = validItems.reduce((sum, item) => sum + item.subtotal, 0);
  const totalQuantity = validItems.reduce((sum, item) => sum + item.quantity, 0);
  const distinctCategories = Array.from(new Set(validItems.map((item) => item.category)));
  const wasteType = distinctCategories.length === 1 ? distinctCategories[0] : "Multiple";

  const breakdown = validItems
    .map((item) => item.category + " - " + item.bagSize + " x" + item.quantity + " = Rs." + item.subtotal)
    .join("; ");
  const finalNotes = notes
    ? notes + " | Items: " + breakdown
    : "Items: " + breakdown;

  const booking = {
    service: wasteType,
    price: totalPrice,
    name,
    phone,
    email: "",
    address,
    area,
    date,
    slot,
    notes: finalNotes,
    waste_type: wasteType,
    quantity: String(totalQuantity),
    pickup_address: area ? `${address}, ${area}` : address,
    district: "",
    pickup_date: date,
  };

  // Prevent repeated submissions
  const submitButton = form.querySelector('[type="submit"]');
  const originalButtonText = submitButton
    ? submitButton.textContent
    : "Confirm Booking";

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";
  }

  try {
    // Save booking to the SQLite backend
    const result = await api.createPickup(booking);

    if (!result || !result.booking) {
      throw new Error(
        result?.message || "The server did not confirm your booking.",
      );
    }

    // Use the ID generated by the backend
    const confirmedBooking = {
      ...booking,
      ...result.booking,
      id: result.booking.id,
    };

    showBookingSuccess(confirmedBooking);
  } catch (error) {
    console.error("Booking submission failed:", error);

    showFormError(
      error.message ||
        "Could not submit your booking. Please check your connection and try again.",
    );
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalButtonText;
    }
  }
}

function currentSelectionItem() {
  const options = getActiveOptions();
  const selected = options[selectedBagIndex] || options[0];
  const unitPrice = selected ? selected.price : 0;
  return {
    category: activeCategory,
    bagSize: selected ? selected.label : "",
    unitPrice,
    quantity: bagCount,
    subtotal: unitPrice * bagCount,
  };
}

// ---------- Show Booking Success ----------

function showBookingSuccess(booking) {
  if (!booking.id) {
    showFormError("The booking was saved, but no booking ID was returned.");
    return;
  }

  // Hide form after confirmed backend response
  form.hidden = true;

  // Display booking ID
  newIdBox.textContent = booking.id;

  // Prepare WhatsApp message
  const message =
    "Hello, I booked a waste pickup.\n\n" +
    "Booking ID: " +
    booking.id +
    "\n" +
    "Service: " +
    booking.service +
    "\n" +
    "Price: \u20B9" +
    booking.price +
    "\n" +
    "Name: " +
    booking.name +
    "\n" +
    "Phone: " +
    booking.phone +
    "\n" +
    "Pickup date: " +
    window.formatDate(booking.date || booking.pickup_date) +
    "\n" +
    "Time slot: " +
    booking.slot +
    "\n" +
    "Address: " +
    booking.address +
    ", " +
    booking.area;

  // Set WhatsApp link
  if (waLink) {
    waLink.href = window.whatsappLink(BUSINESS_NUMBER, message);
    waLink.rel = "noopener noreferrer";
  }

  // Show success message
  successBox.hidden = false;

  // Move the page to the success message
  successBox.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
}