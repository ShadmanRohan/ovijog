const SUPABASE_URL = "https://ihzjdpjwgnhokququmwk.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_tr9cAMiBiMxMdJnzNKAV5A_fEiOSgDF";

let _supabaseClient = null;

function normalizeMobile(raw) {
  const value = String(raw || "").trim().replace(/[^\d]/g, "");
  if (!value) return "";
  // Try to standardize Bangladesh numbers to 11-digit local form (01XXXXXXXXX)
  if (value.length === 11 && value.startsWith("01")) return value;
  if (value.length === 13 && value.startsWith("880")) return `0${value.slice(3)}`;
  if (value.length > 11) {
    const tail = value.slice(-11);
    if (tail.startsWith("01")) return tail;
  }
  return value;
}

function mobileVariants(raw) {
  const trimmed = String(raw || "").trim();
  const norm = normalizeMobile(trimmed);
  const variants = new Set();
  if (trimmed) variants.add(trimmed);
  if (norm) {
    variants.add(norm);
    if (norm.startsWith("01")) variants.add(`+88${norm}`);
    if (norm.startsWith("01")) variants.add(`88${norm}`);
  }
  return Array.from(variants).filter(Boolean);
}

async function getSupabase() {
  if (_supabaseClient) return _supabaseClient;
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  _supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
    global: {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
    },
  });
  return _supabaseClient;
}

function makeError(error, fallback) {
  if (!error) return null;
  if (typeof error === "string") return { message: error };
  const status = error.status || error.code || null;
  let message = error.message || fallback || "Unknown error";
  if (String(status) === "404") {
    message = "Supabase table or endpoint not found (404). Run migrations with `supabase db push`, and verify `complaints` table exists in public schema.";
  }
  return { message, status, raw: error };
}

async function compressImage(file, maxWidth = 800, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const width = Math.round(img.width * scale);
        const height = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("Failed to compress image"));
            const compressed = new File([blob], "photo.jpg", { type: "image/jpeg" });
            resolve(compressed);
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("Invalid image"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

async function uploadPhoto(file, complaintId) {
  try {
    const supabase = await getSupabase();
    const compressed = await compressImage(file, 800, 0.75);
    const timestamp = Date.now();
    const safeComplaintId = complaintId || crypto.randomUUID();
    const path = `complaints/${safeComplaintId}/${timestamp}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from("complaint-photos")
      .upload(path, compressed, { contentType: "image/jpeg", upsert: false });

    if (uploadError) {
      return { data: null, error: makeError(uploadError, "Photo upload failed") };
    }

    const { data: pub } = supabase.storage.from("complaint-photos").getPublicUrl(path);
    return { data: { publicUrl: pub?.publicUrl || null }, error: null };
  } catch (error) {
    return { data: null, error: makeError(error, "Photo upload failed") };
  }
}

async function submitComplaint(formData, photoFile) {
  try {
    const supabase = await getSupabase();
    let photoUrl = null;
    const complaintId = crypto.randomUUID();

    if (photoFile) {
      const uploaded = await uploadPhoto(photoFile, complaintId);
      if (uploaded.error) return { data: null, error: uploaded.error };
      photoUrl = uploaded.data?.publicUrl || null;
    }

    const payload = {
      id: complaintId,
      tracking_id: formData?.tracking_id || null,
      name: formData?.name || "",
      mobile: normalizeMobile(formData?.mobile || ""),
      upazila: formData?.upazila || "",
      union_name: formData?.union_name || "",
      village: formData?.village || "",
      category: formData?.category || "other",
      description: formData?.description || null,
      gps_lat: formData?.gps_lat || null,
      gps_lng: formData?.gps_lng || null,
      photo_url: photoUrl,
    };

    const { data, error } = await supabase
      .from("complaints")
      .insert(payload)
      .select("tracking_id")
      .single();

    if (error) return { data: null, error: makeError(error, "Submit failed") };
    return { data: { tracking_id: data?.tracking_id }, error: null };
  } catch (error) {
    return { data: null, error: makeError(error, "Submit failed") };
  }
}

async function getComplaintsByMobile(mobile) {
  try {
    const supabase = await getSupabase();
    const variants = mobileVariants(mobile);
    let query = supabase.from("complaints").select("*");
    if (variants.length === 1) {
      query = query.eq("mobile", variants[0]);
    } else if (variants.length > 1) {
      query = query.or(variants.map((v) => `mobile.eq.${v}`).join(","));
    } else {
      return { data: [], error: null };
    }
    const { data, error } = await query.order("created_at", { ascending: false });
    return { data: data || [], error: makeError(error, "Fetch failed") };
  } catch (error) {
    return { data: [], error: makeError(error, "Fetch failed") };
  }
}

async function getComplaintByTrackingId(trackingId) {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("complaints")
      .select("*")
      .eq("tracking_id", trackingId)
      .single();
    return { data: data || null, error: makeError(error, "Fetch failed") };
  } catch (error) {
    return { data: null, error: makeError(error, "Fetch failed") };
  }
}

async function getAllComplaints(filters = {}) {
  try {
    const supabase = await getSupabase();
    let query = supabase.from("complaints").select("*", { count: "exact" });

    if (filters.status && filters.status !== "all") query = query.eq("status", filters.status);
    if (filters.upazila && filters.upazila !== "all") query = query.eq("upazila", filters.upazila);
    if (filters.category && filters.category !== "all") query = query.eq("category", filters.category);
    if (filters.search) {
      const search = filters.search.trim();
      query = query.or(`name.ilike.%${search}%,tracking_id.ilike.%${search}%`);
    }

    query = query.order("created_at", { ascending: false });

    if (typeof filters.offset === "number" && typeof filters.limit === "number") {
      query = query.range(filters.offset, filters.offset + filters.limit - 1);
    } else if (typeof filters.limit === "number") {
      query = query.limit(filters.limit);
    }

    const { data, count, error } = await query;
    return { data: data || [], count: count || 0, error: makeError(error, "Fetch failed") };
  } catch (error) {
    return { data: [], count: 0, error: makeError(error, "Fetch failed") };
  }
}

async function getComplaintStats() {
  try {
    const supabase = await getSupabase();
    const now = Date.now();
    const urgentCutoffIso = new Date(now - 48 * 60 * 60 * 1000).toISOString();

    const [{ count: newCount }, { count: reviewCount }, { count: actionCount }, { count: resolvedCount }, { count: urgentCount }] =
      await Promise.all([
        supabase.from("complaints").select("*", { count: "exact", head: true }).eq("status", "new"),
        supabase.from("complaints").select("*", { count: "exact", head: true }).eq("status", "under_review"),
        supabase.from("complaints").select("*", { count: "exact", head: true }).eq("status", "action_taken"),
        supabase.from("complaints").select("*", { count: "exact", head: true }).eq("status", "resolved"),
        supabase
          .from("complaints")
          .select("*", { count: "exact", head: true })
          .eq("status", "new")
          .lt("created_at", urgentCutoffIso),
      ]);

    return {
      data: {
        new: newCount || 0,
        under_review: reviewCount || 0,
        action_taken: actionCount || 0,
        resolved: resolvedCount || 0,
        urgent: urgentCount || 0,
      },
      error: null,
    };
  } catch (error) {
    return { data: null, error: makeError(error, "Stats failed") };
  }
}

async function updateComplaintStatus(id, status, adminResponse, internalNote) {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("complaints")
      .update({
        status,
        admin_response: adminResponse || null,
        internal_note: internalNote || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("*")
      .single();
    return { data: data || null, error: makeError(error, "Update failed") };
  } catch (error) {
    return { data: null, error: makeError(error, "Update failed") };
  }
}

async function signInAdmin(email, password) {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    return { data: data || null, error: makeError(error, "Login failed") };
  } catch (error) {
    return { data: null, error: makeError(error, "Login failed") };
  }
}

async function signOut() {
  try {
    const supabase = await getSupabase();
    const { error } = await supabase.auth.signOut();
    return { data: true, error: makeError(error, "Logout failed") };
  } catch (error) {
    return { data: false, error: makeError(error, "Logout failed") };
  }
}

async function getCurrentUser() {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase.auth.getUser();
    return { data: data?.user || null, error: makeError(error, "Session check failed") };
  } catch (error) {
    return { data: null, error: makeError(error, "Session check failed") };
  }
}

async function onAuthStateChange(callback) {
  const supabase = await getSupabase();
  return supabase.auth.onAuthStateChange(callback);
}

window.OvoijogSupabase = {
  getSupabase,
  submitComplaint,
  getComplaintsByMobile,
  getComplaintByTrackingId,
  getAllComplaints,
  getComplaintStats,
  updateComplaintStatus,
  uploadPhoto,
  signInAdmin,
  signOut,
  getCurrentUser,
  onAuthStateChange,
};
