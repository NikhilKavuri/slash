import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const TRENDING_ITEMS = [
  {
    title: "NEWME White Polka Dot Tube Top",
    brand: "NEWME",
    category: "Fashion & Apparel",
    culture_tag: "VIRAL AESTHETIC 🎀",
    best_price: 799,
    mrp: 999,
    best_store: "NEWME",
    fastest_store: "NEWME (2-3 Days)",
    savings: 200,
    discount_percent: 20,
    sample_query: "https://newme.asia/product/white-polka-dot-tube-top-4",
    image:
      "https://assets.newme.asia/wp-content/uploads/2026/07/17121641c5cf1266/NM-PRC-445-BLS-26-JUL-35660-WHITE(1).webp",
  },
  {
    title: "GOBOULT Mustang Muscle Smart Watch (2.01\" Curved HD Display)",
    brand: "Boult",
    category: "Electronics & Wearables",
    culture_tag: "TECH GRAIL ⚡",
    best_price: 1499,
    mrp: 4999,
    best_store: "Amazon",
    fastest_store: "Amazon Prime",
    savings: 3500,
    discount_percent: 70,
    sample_query: "https://www.amazon.in/dp/B0GYYM57FP",
    image: "https://m.media-amazon.com/images/I/61SSVxTSs3L._SL1500_.jpg",
  },
  {
    title: "Minimalist 10% Niacinamide Face Serum with Zinc (30ml)",
    brand: "Minimalist",
    category: "Skincare",
    culture_tag: "SKINCARE SAVIOR 🧴",
    best_price: 489,
    mrp: 599,
    best_store: "Tira",
    fastest_store: "Zepto (10 mins)",
    savings: 110,
    discount_percent: 18,
    sample_query: "Minimalist Niacinamide 10% Face Serum 30ml",
    image:
      "https://images.unsplash.com/photo-1620916566398-39f1143ab7be?auto=format&fit=crop&w=500&q=80",
  },
  {
    title: "Philips Series 1000 Cordless Beard Trimmer (BT1232/15)",
    brand: "Philips",
    category: "Grooming",
    culture_tag: "CLEAN FADE ⚡",
    best_price: 799,
    mrp: 1195,
    best_store: "Amazon",
    fastest_store: "Flipkart Assured",
    savings: 396,
    discount_percent: 33,
    sample_query: "Philips BT1232 15 Cordless Beard Trimmer",
    image:
      "https://images.unsplash.com/photo-1621607512214-68297480165e?auto=format&fit=crop&w=500&q=80",
  },
  {
    title: "MuscleBlaze Biozyme Performance Whey (1kg Rich Chocolate)",
    brand: "MuscleBlaze",
    category: "Fitness & Nutrition",
    culture_tag: "GYM RAT GRAIL 🏋️",
    best_price: 1899,
    mrp: 2499,
    best_store: "Amazon",
    fastest_store: "Blinkit (12 mins)",
    savings: 600,
    discount_percent: 24,
    sample_query: "MuscleBlaze Biozyme Performance Whey Protein 1kg",
    image:
      "https://images.unsplash.com/photo-1579722821273-0f6c7d44362f?auto=format&fit=crop&w=500&q=80",
  },
  {
    title: "Maybelline New York Lash Sensational Sky High Mascara",
    brand: "Maybelline",
    category: "Makeup",
    culture_tag: "BADDIE VIBES 💅",
    best_price: 629,
    mrp: 799,
    best_store: "Amazon",
    fastest_store: "Tira Express",
    savings: 170,
    discount_percent: 21,
    sample_query: "Maybelline Lash Sensational Sky High Mascara",
    image:
      "https://images.unsplash.com/photo-1586495777744-4413f21062fa?auto=format&fit=crop&w=500&q=80",
  },
];

export async function GET() {
  return NextResponse.json(TRENDING_ITEMS);
}
