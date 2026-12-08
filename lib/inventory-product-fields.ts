/** Category presets + required fields for easy IT product entry. */

export type ProductFieldType = "text" | "number" | "select";

export type ProductFieldDef = {
  key: string;
  label: string;
  required?: boolean;
  type?: ProductFieldType;
  placeholder?: string;
  options?: string[];
  /** Store in inventory_items.specs JSON (true) vs top-level column */
  inSpecs?: boolean;
};

export type ProductCategoryDef = {
  id: string;
  label: string;
  unitDefault: string;
  trackSerialDefault: boolean;
  /** Hint under the form */
  hint: string;
  fields: ProductFieldDef[];
};

const SHARED_TOP: ProductFieldDef[] = [
  {
    key: "sku",
    label: "SKU / Code",
    required: true,
    placeholder: "e.g. LAP-DEL-5540",
  },
  {
    key: "name",
    label: "Product name",
    required: true,
    placeholder: "e.g. Dell Latitude 5540",
  },
  {
    key: "brand",
    label: "Brand",
    required: true,
    placeholder: "e.g. Dell, Kingston, Samsung",
  },
  {
    key: "model",
    label: "Model",
    required: true,
    placeholder: "e.g. Latitude 5540 / Fury Beast",
  },
];

export const PRODUCT_CATEGORIES: ProductCategoryDef[] = [
  {
    id: "Laptop",
    label: "Laptop",
    unitDefault: "pcs",
    trackSerialDefault: true,
    hint: "Laptops need CPU, RAM and storage so IT can match employee needs.",
    fields: [
      ...SHARED_TOP,
      {
        key: "cpu",
        label: "CPU / Processor",
        required: true,
        inSpecs: true,
        placeholder: "e.g. Intel i7-1365U",
      },
      {
        key: "ram_gb",
        label: "RAM (GB)",
        required: true,
        type: "number",
        inSpecs: true,
        placeholder: "16",
      },
      {
        key: "storage",
        label: "Storage",
        required: true,
        inSpecs: true,
        placeholder: "e.g. 512GB NVMe SSD",
      },
      {
        key: "screen_size",
        label: "Screen size",
        required: false,
        inSpecs: true,
        placeholder: 'e.g. 15.6"',
      },
      {
        key: "os",
        label: "OS",
        required: false,
        inSpecs: true,
        placeholder: "Windows 11 Pro",
      },
    ],
  },
  {
    id: "RAM",
    label: "RAM",
    unitDefault: "pcs",
    trackSerialDefault: false,
    hint: "RAM modules: capacity, DDR type and speed are required.",
    fields: [
      ...SHARED_TOP,
      {
        key: "capacity_gb",
        label: "Capacity (GB)",
        required: true,
        type: "number",
        inSpecs: true,
        placeholder: "16",
      },
      {
        key: "ram_type",
        label: "Type",
        required: true,
        type: "select",
        inSpecs: true,
        options: ["DDR3", "DDR4", "DDR5", "LPDDR4", "LPDDR5"],
      },
      {
        key: "speed_mhz",
        label: "Speed (MHz)",
        required: true,
        type: "number",
        inSpecs: true,
        placeholder: "3200",
      },
      {
        key: "form_factor",
        label: "Form factor",
        required: false,
        type: "select",
        inSpecs: true,
        options: ["SODIMM", "DIMM", "Other"],
      },
    ],
  },
  {
    id: "Hard Disk",
    label: "Hard Disk / SSD",
    unitDefault: "pcs",
    trackSerialDefault: true,
    hint: "Drives need capacity, HDD/SSD/NVMe type and interface.",
    fields: [
      ...SHARED_TOP,
      {
        key: "capacity_gb",
        label: "Capacity (GB)",
        required: true,
        type: "number",
        inSpecs: true,
        placeholder: "1000",
      },
      {
        key: "drive_type",
        label: "Drive type",
        required: true,
        type: "select",
        inSpecs: true,
        options: ["HDD", "SSD", "NVMe"],
      },
      {
        key: "interface",
        label: "Interface",
        required: true,
        type: "select",
        inSpecs: true,
        options: ["SATA", "NVMe M.2", "USB", "SAS", "Other"],
      },
      {
        key: "form_factor",
        label: "Form factor",
        required: false,
        type: "select",
        inSpecs: true,
        options: ["2.5\"", "3.5\"", "M.2 2280", "Other"],
      },
    ],
  },
  {
    id: "Monitor",
    label: "Monitor",
    unitDefault: "pcs",
    trackSerialDefault: true,
    hint: "Size and resolution help desk setup.",
    fields: [
      ...SHARED_TOP,
      {
        key: "size_inch",
        label: "Size (inch)",
        required: true,
        type: "number",
        inSpecs: true,
        placeholder: "24",
      },
      {
        key: "resolution",
        label: "Resolution",
        required: true,
        inSpecs: true,
        placeholder: "1920x1080",
      },
      {
        key: "panel",
        label: "Panel",
        required: false,
        type: "select",
        inSpecs: true,
        options: ["IPS", "VA", "TN", "OLED", "Other"],
      },
    ],
  },
  {
    id: "Accessory",
    label: "Keyboard / Mouse / Accessory",
    unitDefault: "pcs",
    trackSerialDefault: false,
    hint: "Peripherals — brand and model are enough for most items.",
    fields: [
      ...SHARED_TOP,
      {
        key: "accessory_type",
        label: "Type",
        required: true,
        type: "select",
        inSpecs: true,
        options: ["Keyboard", "Mouse", "Headset", "Webcam", "Dock", "Cable", "Other"],
      },
      {
        key: "connectivity",
        label: "Connectivity",
        required: false,
        type: "select",
        inSpecs: true,
        options: ["Wired", "Wireless", "Bluetooth", "Other"],
      },
    ],
  },
  {
    id: "Network",
    label: "Network gear",
    unitDefault: "pcs",
    trackSerialDefault: true,
    hint: "Switches, routers, APs — keep model + type clear.",
    fields: [
      ...SHARED_TOP,
      {
        key: "device_type",
        label: "Device type",
        required: true,
        type: "select",
        inSpecs: true,
        options: ["Switch", "Router", "Access Point", "NIC", "Firewall", "Other"],
      },
      {
        key: "ports",
        label: "Ports / speed",
        required: false,
        inSpecs: true,
        placeholder: "e.g. 24x 1G PoE",
      },
    ],
  },
  {
    id: "Other",
    label: "Other",
    unitDefault: "pcs",
    trackSerialDefault: true,
    hint: "Generic IT item — fill brand/model and optional notes.",
    fields: [
      ...SHARED_TOP,
      {
        key: "notes",
        label: "Notes / specs",
        required: false,
        inSpecs: true,
        placeholder: "Any important details",
      },
    ],
  },
];

export function getProductCategory(id: string): ProductCategoryDef {
  return (
    PRODUCT_CATEGORIES.find((c) => c.id === id) ||
    PRODUCT_CATEGORIES[PRODUCT_CATEGORIES.length - 1]
  );
}

export function validateProductPayload(input: {
  category: string;
  values: Record<string, string>;
}): { ok: true; specs: Record<string, string | number> } | { ok: false; error: string } {
  const cat = getProductCategory(input.category);
  const values = input.values || {};
  const specs: Record<string, string | number> = {};

  for (const field of cat.fields) {
    const raw = String(values[field.key] ?? "").trim();
    if (field.required && !raw) {
      return { ok: false, error: `${field.label} is required` };
    }
    if (!raw) continue;
    if (field.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) {
        return { ok: false, error: `${field.label} must be a positive number` };
      }
      if (field.inSpecs) specs[field.key] = n;
    } else if (field.inSpecs) {
      specs[field.key] = raw;
    }
  }

  return { ok: true, specs };
}

/** Build a readable specs line for tables. */
export function formatSpecsSummary(
  category: string | null | undefined,
  specsRaw: unknown,
): string {
  let specs: Record<string, unknown> = {};
  if (typeof specsRaw === "string" && specsRaw.trim()) {
    try {
      specs = JSON.parse(specsRaw) as Record<string, unknown>;
    } catch {
      return specsRaw.slice(0, 80);
    }
  } else if (specsRaw && typeof specsRaw === "object") {
    specs = specsRaw as Record<string, unknown>;
  }
  const cat = String(category || "");
  const parts: string[] = [];
  if (cat === "Laptop") {
    if (specs.cpu) parts.push(String(specs.cpu));
    if (specs.ram_gb) parts.push(`${specs.ram_gb}GB RAM`);
    if (specs.storage) parts.push(String(specs.storage));
  } else if (cat === "RAM") {
    if (specs.capacity_gb) parts.push(`${specs.capacity_gb}GB`);
    if (specs.ram_type) parts.push(String(specs.ram_type));
    if (specs.speed_mhz) parts.push(`${specs.speed_mhz}MHz`);
  } else if (cat === "Hard Disk") {
    if (specs.capacity_gb) parts.push(`${specs.capacity_gb}GB`);
    if (specs.drive_type) parts.push(String(specs.drive_type));
    if (specs.interface) parts.push(String(specs.interface));
  } else if (cat === "Monitor") {
    if (specs.size_inch) parts.push(`${specs.size_inch}"`);
    if (specs.resolution) parts.push(String(specs.resolution));
  } else if (cat === "Accessory") {
    if (specs.accessory_type) parts.push(String(specs.accessory_type));
    if (specs.connectivity) parts.push(String(specs.connectivity));
  } else if (cat === "Network") {
    if (specs.device_type) parts.push(String(specs.device_type));
    if (specs.ports) parts.push(String(specs.ports));
  } else if (specs.notes) {
    parts.push(String(specs.notes));
  }
  return parts.filter(Boolean).join(" · ");
}
