package com.quoterbackflip.nighttv.data

import org.junit.Assert.assertEquals
import org.junit.Test

class TopicTaggerTest {
    @Test
    fun spaceVideosGoToWeltraum() {
        assertEquals("Weltraum", TopicTagger.guessTopic("Apollo 11 Moon Landing", "NASA footage of the mission", "history"))
    }

    @Test
    fun titleBeatsSearchTerm() {
        assertEquals("Tiere & Natur", TopicTagger.guessTopic("Birds of the forest", "", "space"))
    }

    @Test
    fun retroAdsAreRecognized() {
        assertEquals("Retro & Werbung", TopicTagger.guessTopic("Chevrolet commercial", "Prelinger Archives advertising film, 1950s", ""))
    }

    @Test
    fun searchTermAloneNeverDecides() {
        assertEquals("Gemischt", TopicTagger.guessTopic("Untitled", "", "medicine"))
    }

    @Test
    fun reichFilmIsHistoryNotMedicine() {
        assertEquals("Geschichte", TopicTagger.guessTopic("Das Deutsche Reich 1936", "Aufnahmen aus dem Reichstag", "medicine"))
    }

    @Test
    fun weakDescriptionHitLosesToTitle() {
        assertEquals("Geschichte", TopicTagger.guessTopic("Kaiser Wilhelm in Berlin", "Gesundheit, Körper und Hygiene des Volkes", "health"))
    }

    @Test
    fun videoTypeGuess() {
        assertEquals("documentary", TopicTagger.guessVideoType("A documentary about steel"))
        assertEquals("film", TopicTagger.guessVideoType("Silent film from 1920"))
        assertEquals("other", TopicTagger.guessVideoType("Clip"))
    }
}
