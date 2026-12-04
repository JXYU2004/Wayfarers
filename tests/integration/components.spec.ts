import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { validProfile } from "../fixtures";
import { withLocalTestData } from "./support/test-data";

interface SavedFormRow {
  form_id: string;
  user_id: string;
  json: ReturnType<typeof validProfile>;
  created_at: string;
  updated_at: string;
}

test("real authenticated component updates preserve identity and enforce owner-only access", async ({
  page,
}) => {
  await withLocalTestData(page, async (testData) => {
    const client = () =>
      createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
    const db = client();
    const auth = await db.auth.signInAnonymously();
    if (auth.data.user) testData.registerUser(auth.data.user.id);
    expect(auth.error).toBeNull();
    const answers = {
      ...validProfile(),
      destinations: testData.destinations,
      styleNotes: testData.marker,
    };
    const first = await db.rpc("insert_or_update_form", { p_json: answers }).single<SavedFormRow>();
    expect(first.error).toBeNull();
    expect(typeof first.data!.form_id).toBe("string");
    const updated = await db
      .rpc("update_form_component", { p_component: "interests.hiddenGems", p_value: 10 })
      .single<SavedFormRow>();
    expect(updated.error).toBeNull();
    expect(updated.data).toMatchObject({
      form_id: first.data!.form_id,
      user_id: auth.data.user!.id,
      created_at: first.data!.created_at,
      json: { ...answers, interests: { ...answers.interests, hiddenGems: 10 } },
    });
    expect(updated.data!.updated_at).not.toBe(first.data!.updated_at);
    const score = await db
      .from("interest")
      .select("score,top_3")
      .eq("type", "Hidden gems & local discoveries")
      .single();
    expect(score.error).toBeNull();
    expect(score.data!.score).toBe(10);
    const favourite = await db
      .rpc("update_form_component", {
        p_component: "topInterests",
        p_value: ["nature", "adventure", "hiddenGems"],
      })
      .single<SavedFormRow>();
    expect(favourite.error).toBeNull();
    expect(favourite.data!.form_id).toBe(first.data!.form_id);
    const flag = await db
      .from("interest")
      .select("score,top_3")
      .eq("type", "Hidden gems & local discoveries")
      .single();
    expect(flag.data).toEqual({ score: 10, top_3: true });
    for (const destinations of [[testData.destinations[1]], testData.destinations]) {
      const changed = await db
        .rpc("update_form_component", { p_component: "destinations", p_value: destinations })
        .single<SavedFormRow>();
      expect(changed.error).toBeNull();
      expect(changed.data!.form_id).toBe(first.data!.form_id);
      const linked = await db.from("destination").select("location").order("location");
      expect(linked.error).toBeNull();
      expect(linked.data!.map((r) => r.location)).toEqual([...destinations].sort());
    }
    const before = await db
      .from("form")
      .select("form_id::text,user_id,json,created_at,updated_at")
      .single();
    expect(before.error).toBeNull();
    const invalid = await db.rpc("update_form_component", {
      p_component: "interests.hiddenGems",
      p_value: 11,
    });
    expect(invalid.error?.code).toBe("22023");
    const anonymous = await client().rpc("update_form_component", {
      p_component: "walking",
      p_value: "minimal",
    });
    expect(anonymous.error).not.toBeNull();
    const other = client();
    const otherAuth = await other.auth.signInAnonymously();
    if (otherAuth.data.user) testData.registerUser(otherAuth.data.user.id);
    expect(otherAuth.error).toBeNull();
    const missing = await other.rpc("update_form_component", {
      p_component: "walking",
      p_value: "minimal",
    });
    expect(missing.error?.code).toBe("P0002");
    const otherForm = await other
      .rpc("insert_or_update_form", { p_json: answers })
      .single<SavedFormRow>();
    expect(otherForm.error).toBeNull();
    const otherChanged = await other
      .rpc("update_form_component", { p_component: "walking", p_value: "minimal" })
      .single<SavedFormRow>();
    expect(otherChanged.error).toBeNull();
    expect(otherChanged.data!.user_id).toBe(otherAuth.data.user!.id);
    const forged = await other.rpc("update_form_component", {
      p_component: "user_id",
      p_value: auth.data.user!.id,
    });
    expect(forged.error?.code).toBe("22023");
    const after = await db
      .from("form")
      .select("form_id::text,user_id,json,created_at,updated_at")
      .single();
    expect(after.error).toBeNull();
    expect(after.data).toEqual(before.data);
    const direct = await db
      .from("form")
      .update({ json: answers })
      .eq("user_id", auth.data.user!.id);
    expect(direct.error).not.toBeNull();
    const privateCall = await db
      .schema("wayfarers_private")
      .rpc("form_component_value", { p_component: "walking", p_value: "minimal" });
    expect(privateCall.error).not.toBeNull();
  });
});
