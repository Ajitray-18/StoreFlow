package com.storeflow;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PasswordsTest {
    @Test void hashesHaveExpectedProperties() {
        String salt=Passwords.random(16);
        String hash=Passwords.passwordHash("test-password-123",salt);
        assertEquals(64,hash.length());
        assertTrue(Passwords.equal(hash,Passwords.passwordHash("test-password-123",salt)));
        assertFalse(Passwords.equal(hash,Passwords.passwordHash("wrong-password-123",salt)));
        assertNotEquals(hash,Passwords.passwordHash("test-password-123",Passwords.random(16)));
        assertEquals(64,Passwords.tokenHash(Passwords.random(32)).length());
    }
}
