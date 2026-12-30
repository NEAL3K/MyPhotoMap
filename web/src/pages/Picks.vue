<template><PicksWindow :start-settings="route.query.settings === '1'" @close="router.push('/gallery')" /></template>
<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import PicksWindow from '../components/gallery/PicksWindow.vue'
const route = useRoute()
const router = useRouter()
</script>
