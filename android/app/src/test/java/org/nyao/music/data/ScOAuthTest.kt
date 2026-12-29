package org.nyao.music.data

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ScOAuthTest {
    @Test fun pkceS256MatchesStandardExample() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            ScOAuth.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
    }

    @Test fun callbackRequiresFreshMatchingState() {
        val p = JSONObject().put("created", 900L).put("state", "example")
        assertTrue(ScOAuth.valid(p, "example", 1000L))
        assertFalse(ScOAuth.valid(p, "other", 1000L))
        assertFalse(ScOAuth.valid(p, "example", 180901L))
        assertFalse(ScOAuth.valid(p, "example", 899L))
    }

    @Test fun paginationOnlyUsesOfficialOrigin() {
        assertEquals("https://api.soundcloud.com/me", ScOAuth.apiUrl("/me").toString())
        assertEquals("api.soundcloud.com", ScOAuth.apiUrl("https://api.soundcloud.com/me?offset=20").host)
        for (bad in listOf("https://example.org/me", "http://api.soundcloud.com/me", "//example.org",
            "https://api.soundcloud.com:9443/me", "https://user@api.soundcloud.com/me")) {
            assertTrue(runCatching { ScOAuth.apiUrl(bad) }.isFailure)
        }
    }

    @Test fun urnAndNumericIdsUseSameLibraryKey() {
        assertEquals("123", ScOAuth.normalize(JSONObject().put("urn", "soundcloud:tracks:123"))?.getString("id"))
        assertEquals("123", ScOAuth.normalize(JSONObject().put("id", 123))?.getString("id"))
        assertNull(ScOAuth.normalize(JSONObject()))
    }
}
