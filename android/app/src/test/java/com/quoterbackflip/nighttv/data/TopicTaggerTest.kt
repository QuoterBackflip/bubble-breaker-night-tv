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
    fun unknownFallsBackToSearchTerm() {
        assertEquals("xyz", TopicTagger.guessTopic("Untitled", "", "xyz"))
    }

    @Test
    fun videoTypeGuess() {
        assertEquals("documentary", TopicTagger.guessVideoType("A documentary about steel"))
        assertEquals("film", TopicTagger.guessVideoType("Silent film from 1920"))
        assertEquals("other", TopicTagger.guessVideoType("Clip"))
    }
}
