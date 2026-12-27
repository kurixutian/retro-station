package com.retrostation.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class BackupFolderSanitizerTest {

    @Test
    public void acceptsValidSegments() {
        assertTrue(BackupFolderPlugin.isSafeSegment("manifest.json"));
        assertTrue(BackupFolderPlugin.isSafeSegment("roms"));
        assertTrue(BackupFolderPlugin.isSafeSegment("my-game_v1.2.nds"));
        assertTrue(BackupFolderPlugin.isSafeSegment("Save File (USA).srm"));
        assertTrue(BackupFolderPlugin.isSafeSegment("a..b.sav"));
    }

    @Test
    public void rejectsNullEmptyAndWhitespace() {
        assertFalse(BackupFolderPlugin.isSafeSegment(null));
        assertFalse(BackupFolderPlugin.isSafeSegment(""));
        assertFalse(BackupFolderPlugin.isSafeSegment("   "));
        assertFalse(BackupFolderPlugin.isSafeSegment("\t"));
    }

    @Test
    public void rejectsDotTraversal() {
        assertFalse(BackupFolderPlugin.isSafeSegment("."));
        assertFalse(BackupFolderPlugin.isSafeSegment(".."));
        assertFalse(BackupFolderPlugin.isSafeSegment(" .. "));
        assertFalse(BackupFolderPlugin.isSafeSegment(" . "));
    }

    @Test
    public void rejectsPathSeparators() {
        assertFalse(BackupFolderPlugin.isSafeSegment("roms/game.nds"));
        assertFalse(BackupFolderPlugin.isSafeSegment("../evil"));
        assertFalse(BackupFolderPlugin.isSafeSegment("dir\\file"));
        assertFalse(BackupFolderPlugin.isSafeSegment("/"));
        assertFalse(BackupFolderPlugin.isSafeSegment("\\"));
    }

    @Test
    public void rejectsControlCharacters() {
        assertFalse(BackupFolderPlugin.isSafeSegment("bad\0name"));
        assertFalse(BackupFolderPlugin.isSafeSegment("bad\nname"));
        assertFalse(BackupFolderPlugin.isSafeSegment("bad\rname"));
        assertFalse(BackupFolderPlugin.isSafeSegment("bad\u001fname"));
        assertFalse(BackupFolderPlugin.isSafeSegment("bad\u007fname"));
    }
}
